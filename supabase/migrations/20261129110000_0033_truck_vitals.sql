-- 0033. Fuel level and engine state on the live map's unit card (feedback item
-- 1, phase B; docs/superpowers/specs/2026-11-29-live-unit-card-design.md).
-- The minute sync reads each vehicle's latest fuel level and engine state from
-- the provider (Samsara: /fleet/vehicles/stats?types=fuelPercents,engineStates,
-- the token's Vehicle Statistics read, the same permission as GPS) and keeps
-- them on the truck's position row, each with the time the provider gives it.
--
-- truck_positions gains fuel_percent (whole percent 0..100) with fuel_at, and
-- engine_state (off, on, idle) with engine_at, each time the provider's time
-- of that reading; a value and its time are null together. Readers: as the
-- table (dispatch:view or loads:view, 0009); the table-wide select grant
-- covers the new columns, and no client may write them. The readings belong
-- to the vehicle that sent them: when a new fix names another vehicle
-- (external_vehicle_id changes, as after a truck is linked to another
-- vehicle), the trigger truck_positions_vehicle_change clears both parts, so
-- the new vehicle's readings are written even if they are older.
--
-- Writer: upsert_truck_vitals(), service role only, under the rules of
-- upsert_truck_positions: nothing for a room whose connection is absent or off
-- or whose room is archived; a row naming a truck outside the room aborts the
-- call (23503); a malformed row aborts it (22023 'invalid_rows: row <n>:
-- <field>') before anything is written. It writes only onto a truck's existing
-- position row (a truck that never had a fix has none, and its card says "No
-- position yet"), and each part only when its time is newer than the stored
-- one, so an unchanged reading writes nothing. upsert_truck_positions names
-- its columns one by one, so a new fix of the same vehicle leaves the two
-- parts as they are; a reset of the connection (reset_telematics_sync)
-- deletes the row with them.

begin;

-- ── 1. Columns ─────────────────────────────────────────────────────────────

alter table public.truck_positions
  add column fuel_percent smallint check (fuel_percent between 0 and 100),
  add column fuel_at timestamptz,
  add column engine_state text check (engine_state in ('off', 'on', 'idle')),
  add column engine_at timestamptz,
  add constraint truck_positions_fuel_pair check ((fuel_percent is null) = (fuel_at is null)),
  add constraint truck_positions_engine_pair check ((engine_state is null) = (engine_at is null));

-- A fix of another vehicle clears the readings of the previous one (owner
-- rights not needed: it only changes the row being written).
create or replace function public.truck_positions_clear_vitals()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.fuel_percent := null;
  new.fuel_at := null;
  new.engine_state := null;
  new.engine_at := null;
  return new;
end;
$$;
revoke all on function public.truck_positions_clear_vitals() from public, anon, authenticated;

create trigger truck_positions_vehicle_change
  before update of external_vehicle_id on public.truck_positions
  for each row
  when (old.external_vehicle_id is distinct from new.external_vehicle_id)
  execute function public.truck_positions_clear_vitals();

-- ── 2. Writing them ────────────────────────────────────────────────────────

-- The first problem of one input row of upsert_truck_vitals (a field name), or
-- null. A row is { truck_id, fuel_percent?, fuel_at?, engine_state?,
-- engine_at? }: each value with its time or neither, and at least one value.
create or replace function public.telematics_vitals_problem(p_row jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_fuel boolean;
  v_engine boolean;
begin
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return 'not an object';
  end if;
  if (p_row - array['truck_id', 'fuel_percent', 'fuel_at', 'engine_state', 'engine_at']) <> '{}'::jsonb then
    return 'unknown key';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'truck_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(p_row ->> 'truck_id', 'uuid') then
    return 'truck_id';
  end if;
  v_fuel := coalesce(pg_catalog.jsonb_typeof(p_row -> 'fuel_percent'), 'null') <> 'null';
  v_engine := coalesce(pg_catalog.jsonb_typeof(p_row -> 'engine_state'), 'null') <> 'null';
  if v_fuel then
    if not public.telematics_json_number(p_row -> 'fuel_percent', 0, 100, true) then
      return 'fuel_percent';
    end if;
    if not public.telematics_json_instant(p_row -> 'fuel_at') then
      return 'fuel_at';
    end if;
  elsif coalesce(pg_catalog.jsonb_typeof(p_row -> 'fuel_at'), 'null') <> 'null' then
    return 'fuel_percent';
  end if;
  if v_engine then
    if pg_catalog.jsonb_typeof(p_row -> 'engine_state') <> 'string'
       or (p_row ->> 'engine_state') not in ('off', 'on', 'idle') then
      return 'engine_state';
    end if;
    if not public.telematics_json_instant(p_row -> 'engine_at') then
      return 'engine_at';
    end if;
  elsif coalesce(pg_catalog.jsonb_typeof(p_row -> 'engine_at'), 'null') <> 'null' then
    return 'engine_state';
  end if;
  if not v_fuel and not v_engine then
    return 'no value';
  end if;
  return null;
end;
$$;

-- Stores the latest fuel level and engine state of trucks of room p_org from
-- p_rows (see telematics_vitals_problem). Returns the number of position rows
-- changed. Of several rows of one truck, the latest reading of each part
-- counts (of equal times, the last row).
create or replace function public.upsert_truck_vitals(p_org uuid, p_rows jsonb)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_i bigint;
  v_problem text;
  v_count int;
begin
  if p_org is null then
    raise exception 'invalid_rows: room is required' using errcode = '22023';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid_rows: an array is required' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_rows) > 5000 then
    raise exception 'invalid_rows: at most 5000 rows per call' using errcode = '22023';
  end if;
  for v_row, v_i in select e.value, e.ordinality from pg_catalog.jsonb_array_elements(p_rows) with ordinality e loop
    v_problem := public.telematics_vitals_problem(v_row);
    if v_problem is not null then
      raise exception 'invalid_rows: row %: %', v_i, v_problem using errcode = '22023';
    end if;
  end loop;

  -- As upsert_truck_positions: nothing for a room whose connection is absent or
  -- off, or whose room is archived; FOR SHARE makes a concurrent disable or
  -- archive wait for this call.
  perform 1
     from public.telematics_connections c
     join public.organizations o on o.id = c.organization_id
    where c.organization_id = p_org and c.is_enabled and o.archived_at is null
      for share of c, o;
  if not found then
    return 0;
  end if;

  -- Every truck must be of the room (as upsert_truck_positions: refused, not skipped).
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) e
     where not exists (select 1 from public.trucks t where t.organization_id = p_org and t.id = (e.value ->> 'truck_id')::uuid)
  ) then
    raise exception 'truck_positions_truck_fk: a row names a truck outside the room'
      using errcode = '23503', constraint = 'truck_positions_truck_fk';
  end if;

  with r as (
    select (e.value ->> 'truck_id')::uuid as truck_id,
           -- Through numeric: the validator accepts a whole-valued decimal such as 62.0.
           (e.value ->> 'fuel_percent')::numeric::smallint as fuel_percent,
           (e.value ->> 'fuel_at')::timestamptz as fuel_at,
           e.value ->> 'engine_state' as engine_state,
           (e.value ->> 'engine_at')::timestamptz as engine_at,
           e.ordinality as n
      from pg_catalog.jsonb_array_elements(p_rows) with ordinality e
  ),
  fuel as (
    select distinct on (r.truck_id) r.truck_id, r.fuel_percent, r.fuel_at
      from r
     where r.fuel_at is not null
     order by r.truck_id, r.fuel_at desc, r.n desc
  ),
  engine as (
    select distinct on (r.truck_id) r.truck_id, r.engine_state, r.engine_at
      from r
     where r.engine_at is not null
     order by r.truck_id, r.engine_at desc, r.n desc
  ),
  x as (
    select coalesce(f.truck_id, g.truck_id) as truck_id, f.fuel_percent, f.fuel_at, g.engine_state, g.engine_at
      from fuel f
      full join engine g on g.truck_id = f.truck_id
  )
  update public.truck_positions tp
     set fuel_percent = case when x.fuel_at > coalesce(tp.fuel_at, '-infinity'::timestamptz) then x.fuel_percent else tp.fuel_percent end,
         fuel_at = case when x.fuel_at > coalesce(tp.fuel_at, '-infinity'::timestamptz) then x.fuel_at else tp.fuel_at end,
         engine_state = case when x.engine_at > coalesce(tp.engine_at, '-infinity'::timestamptz) then x.engine_state else tp.engine_state end,
         engine_at = case when x.engine_at > coalesce(tp.engine_at, '-infinity'::timestamptz) then x.engine_at else tp.engine_at end
    from x
   where tp.organization_id = p_org
     and tp.truck_id = x.truck_id
     -- Only a newer reading writes; never another room's row.
     and (x.fuel_at > coalesce(tp.fuel_at, '-infinity'::timestamptz)
          or x.engine_at > coalesce(tp.engine_at, '-infinity'::timestamptz));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.telematics_vitals_problem(jsonb) from public, anon, authenticated;
revoke all on function public.upsert_truck_vitals(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.telematics_vitals_problem(jsonb) to service_role;
grant execute on function public.upsert_truck_vitals(uuid, jsonb) to service_role;

-- ── 3. Self-tests inside this transaction ──────────────────────────────────
-- Comparisons use IS DISTINCT FROM, so a part that is missing (null) fails them.

do $$
declare
  t text;
  v_org uuid;
  v_other uuid;
  v_truck uuid;
  v_parked uuid;
  v_foreign uuid;
  v_n int;
  v_failed boolean;
  v_message text;
  v_case jsonb;
  v_row public.truck_positions;
  v_now timestamptz := pg_catalog.now();
  -- ISO-8601 text of now and of an hour ahead, as JSON carries them.
  v_iso text := pg_catalog.to_jsonb(pg_catalog.now()) #>> '{}';
  v_future text := pg_catalog.to_jsonb(pg_catalog.now() + interval '1 hour') #>> '{}';
begin
  -- Rights: only the service role writes; clients read the columns, never write them.
  if has_function_privilege('anon', 'public.upsert_truck_vitals(uuid, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.upsert_truck_vitals(uuid, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.upsert_truck_vitals(uuid, jsonb)', 'execute') then
    raise exception '0033: wrong execute grants on upsert_truck_vitals';
  end if;
  foreach t in array array['public.telematics_vitals_problem(jsonb)', 'public.truck_positions_clear_vitals()'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0033: a client may execute %', t;
    end if;
  end loop;
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'upsert_truck_vitals') <> 1
     or not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'upsert_truck_vitals'
                     and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0033: upsert_truck_vitals is not one security definer function with search_path = ''''';
  end if;
  if (select pg_catalog.count(*) from pg_trigger g where g.tgrelid = 'public.truck_positions'::regclass
       and g.tgname = 'truck_positions_vehicle_change' and not g.tgisinternal) <> 1 then
    raise exception '0033: the trigger truck_positions_vehicle_change is missing';
  end if;
  foreach t in array array['fuel_percent', 'fuel_at', 'engine_state', 'engine_at'] loop
    if has_column_privilege('anon', 'public.truck_positions', t, 'select') then
      raise exception '0033: anon may read truck_positions.%', t;
    end if;
    if has_column_privilege('authenticated', 'public.truck_positions', t, 'insert')
       or has_column_privilege('authenticated', 'public.truck_positions', t, 'update') then
      raise exception '0033: authenticated may write truck_positions.%', t;
    end if;
    if not has_column_privilege('authenticated', 'public.truck_positions', t, 'select') then
      raise exception '0033: authenticated cannot read truck_positions.%', t;
    end if;
  end loop;

  -- Behaviour (the rows are removed below).
  insert into public.organizations (name) values ('0033 self-test') returning id into v_org;
  insert into public.organizations (name) values ('0033 self-test other') returning id into v_other;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_truck;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-2') returning id into v_parked;
  insert into public.trucks (organization_id, unit_number) values (v_other, 'ST-3') returning id into v_foreign;
  insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);
  insert into public.truck_positions (organization_id, truck_id, lat, lng, located_at, external_vehicle_id)
    values (v_org, v_truck, 41.88, -87.63, v_now - interval '1 minute', 'sim-1');

  -- A first reading of both parts writes one row.
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'fuel_percent', 62, 'fuel_at', pg_catalog.to_jsonb(v_now - interval '10 minutes'),
    'engine_state', 'idle', 'engine_at', pg_catalog.to_jsonb(v_now - interval '20 minutes'))));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_n is distinct from 1 or v_row.fuel_percent is distinct from 62::smallint or v_row.engine_state is distinct from 'idle'
     or v_row.fuel_at is distinct from v_now - interval '10 minutes' or v_row.engine_at is distinct from v_now - interval '20 minutes' then
    raise exception '0033 behaviour: the first reading was not stored (% rows)', v_n;
  end if;
  -- The same reading again, and older readings of both parts: nothing written.
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 62, 'fuel_at', pg_catalog.to_jsonb(v_now - interval '10 minutes')),
    pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 70, 'fuel_at', pg_catalog.to_jsonb(v_now - interval '30 minutes'),
                                  'engine_state', 'off', 'engine_at', pg_catalog.to_jsonb(v_now - interval '40 minutes'))));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_n is distinct from 0 or v_row.fuel_percent is distinct from 62::smallint or v_row.engine_state is distinct from 'idle' then
    raise exception '0033 behaviour: an old or repeated reading was written (% rows)', v_n;
  end if;
  -- A newer engine state alone: written, the fuel part stays; of two rows the latest counts.
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_state', 'on', 'engine_at', pg_catalog.to_jsonb(v_now - interval '2 minutes')),
    pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_state', 'off', 'engine_at', pg_catalog.to_jsonb(v_now - interval '5 minutes'))));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_n is distinct from 1 or v_row.engine_state is distinct from 'on' or v_row.engine_at is distinct from v_now - interval '2 minutes'
     or v_row.fuel_percent is distinct from 62::smallint or v_row.fuel_at is distinct from v_now - interval '10 minutes' then
    raise exception '0033 behaviour: a newer engine state was not stored alone (% rows)', v_n;
  end if;
  -- A newer fuel level alone: written, the engine part stays.
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'fuel_percent', 61, 'fuel_at', pg_catalog.to_jsonb(v_now - interval '1 minute'))));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_n is distinct from 1 or v_row.fuel_percent is distinct from 61::smallint
     or v_row.engine_state is distinct from 'on' or v_row.engine_at is distinct from v_now - interval '2 minutes' then
    raise exception '0033 behaviour: a newer fuel level was not stored alone (% rows)', v_n;
  end if;
  -- A new fix of the same vehicle keeps both parts.
  perform public.upsert_truck_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'lat', 41.9, 'lng', -87.6, 'located_at', pg_catalog.to_jsonb(v_now), 'external_vehicle_id', 'sim-1')));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_row.located_at is distinct from v_now or v_row.fuel_percent is distinct from 61::smallint or v_row.engine_state is distinct from 'on' then
    raise exception '0033 behaviour: a new fix of the same vehicle changed the fuel level or engine state';
  end if;
  -- A fix of another vehicle (the truck linked to a new vehicle) clears both parts,
  -- and then that vehicle's older readings are written.
  perform public.upsert_truck_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'lat', 41.95, 'lng', -87.65, 'located_at', pg_catalog.to_jsonb(v_now), 'external_vehicle_id', 'sim-2')));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_row.external_vehicle_id is distinct from 'sim-2' or v_row.fuel_percent is not null or v_row.fuel_at is not null
     or v_row.engine_state is not null or v_row.engine_at is not null then
    raise exception '0033 behaviour: a fix of another vehicle kept the previous vehicle''s readings';
  end if;
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'engine_state', 'off', 'engine_at', pg_catalog.to_jsonb(v_now - interval '3 hours'))));
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_n is distinct from 1 or v_row.engine_state is distinct from 'off' or v_row.fuel_percent is not null then
    raise exception '0033 behaviour: the new vehicle''s older engine state was not written (% rows)', v_n;
  end if;
  -- A truck of the room without a position row: no row is made.
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_parked, 'fuel_percent', 40, 'fuel_at', pg_catalog.to_jsonb(v_now))));
  if v_n is distinct from 0 or exists (select 1 from public.truck_positions where truck_id = v_parked) then
    raise exception '0033 behaviour: a truck without a fix got a position row';
  end if;

  -- Refusals (22023), each naming its own problem.
  for v_case in select e.value from pg_catalog.jsonb_array_elements(pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 62, 'fuel_at', v_iso, 'odometer_mi', 1)), 'says', 'row 1: unknown key'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 101, 'fuel_at', v_iso)), 'says', 'row 1: fuel_percent'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', -1, 'fuel_at', v_iso)), 'says', 'row 1: fuel_percent'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 62.5, 'fuel_at', v_iso)), 'says', 'row 1: fuel_percent'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', '62', 'fuel_at', v_iso)), 'says', 'row 1: fuel_percent'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 62)), 'says', 'row 1: fuel_at'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_at', v_iso)), 'says', 'row 1: fuel_percent'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_state', 'running', 'engine_at', v_iso)), 'says', 'row 1: engine_state'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_state', 'On', 'engine_at', v_iso)), 'says', 'row 1: engine_state'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_at', v_iso)), 'says', 'row 1: engine_state'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_state', 'on', 'engine_at', v_future)), 'says', 'row 1: engine_at'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'engine_state', 'on', 'engine_at', pg_catalog.replace(v_iso, 'T', ' '))), 'says', 'row 1: engine_at'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck)), 'says', 'row 1: no value'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', 'not-a-uuid', 'fuel_percent', 1, 'fuel_at', v_iso)), 'says', 'row 1: truck_id'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 62, 'fuel_at', v_iso), 7), 'says', 'row 2: not an object'),
      pg_catalog.jsonb_build_object('rows', pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 62, 'fuel_at', v_iso), 'says', 'an array is required'))) e loop
    v_failed := false;
    v_message := null;
    begin
      perform public.upsert_truck_vitals(v_org, v_case -> 'rows');
    exception when sqlstate '22023' then
      v_failed := true;
      v_message := sqlerrm;
    end;
    if not v_failed or v_message is distinct from 'invalid_rows: ' || (v_case ->> 'says') then
      raise exception '0033 behaviour: % gave %', v_case -> 'rows', coalesce(v_message, 'no refusal');
    end if;
  end loop;
  begin
    v_failed := false;
    perform public.upsert_truck_vitals(null, '[]'::jsonb);
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0033 behaviour: a call without a room was accepted';
  end if;
  -- A well-formed row naming a truck of another room: the call is refused (23503).
  -- (The room's own row in the same call is never written either: a refused
  -- statement keeps nothing, which needs no test of its own.)
  begin
    v_failed := false;
    perform public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('truck_id', v_truck, 'fuel_percent', 5, 'fuel_at', pg_catalog.to_jsonb(v_now)),
      pg_catalog.jsonb_build_object('truck_id', v_foreign, 'fuel_percent', 50, 'fuel_at', pg_catalog.to_jsonb(v_now))));
  exception when foreign_key_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '0033 behaviour: a row of another room was not refused';
  end if;

  -- Nothing is written for a disabled connection, an absent one, or an archived room.
  update public.telematics_connections set is_enabled = false where organization_id = v_org;
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'fuel_percent', 10, 'fuel_at', pg_catalog.to_jsonb(v_now))));
  if v_n is distinct from 0 then
    raise exception '0033 behaviour: wrote for a disabled connection';
  end if;
  delete from public.telematics_connections where organization_id = v_org;
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'fuel_percent', 10, 'fuel_at', pg_catalog.to_jsonb(v_now))));
  if v_n is distinct from 0 then
    raise exception '0033 behaviour: wrote without a connection';
  end if;
  insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);
  update public.organizations set archived_at = v_now where id = v_org;
  v_n := public.upsert_truck_vitals(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'truck_id', v_truck, 'fuel_percent', 10, 'fuel_at', pg_catalog.to_jsonb(v_now))));
  if v_n is distinct from 0 then
    raise exception '0033 behaviour: wrote for an archived room';
  end if;
  select * into v_row from public.truck_positions where truck_id = v_truck;
  if v_row.fuel_percent is not null then
    raise exception '0033 behaviour: a refused or skipped call wrote the fuel level';
  end if;

  delete from public.truck_positions where organization_id = v_org;
  delete from public.telematics_connections where organization_id = v_org;
  delete from public.trucks where organization_id in (v_org, v_other);
  delete from public.organizations where id in (v_org, v_other);
end $$;

commit;
