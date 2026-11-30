-- 0036. The latest GPS point of each trailer (feedback item 1, phase C): the live
-- map's unit card tells whether the truck's assigned trailer is with the truck,
-- and for that it needs the trailer's own last fix from the provider (Samsara:
-- /fleet/trailers/locations). The shape follows truck_positions (0009) minus
-- what a trailer has no use for (no odometer), keyed by trailer.
--
-- Readers: as truck_positions, dispatch:view or loads:view (spec 10а.6). Writer:
-- upsert_trailer_positions(), service role only, under the rules of
-- upsert_truck_positions: room required; an array of at most 5000 rows; any
-- malformed row aborts the call before anything is written (22023
-- 'invalid_rows: row <n>: <field>'); nothing for a room whose connection is
-- absent or off or whose room is archived (0 rows); a row naming a trailer
-- outside the room aborts the call (23503); of several rows of one trailer
-- the latest counts. No client insert, update or delete.
--
-- An older fix never overwrites a newer one, with one exception: a fix naming
-- another provider vehicle (external_trailer_id changes, as after a TMS
-- trailer is linked to another Samsara trailer) replaces the point even when
-- it is older, because the stored point belongs to the previous vehicle.
--
-- The row-problem check of 0009 names truck fields, so this migration has its
-- own telematics_trailer_position_problem() with the same rules (the shared
-- number and instant checks, the future-fix limit of 5 minutes included).
-- Like the other checks it is kept out of client reach.
--
-- reset_telematics_sync (settings: a changed provider, base URL or token) is
-- replaced with 0017's body plus a delete of the room's trailer points, as it
-- already drops the room's truck positions and hours.

begin;

-- ── 1. The table ───────────────────────────────────────────────────────────

create table public.trailer_positions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  trailer_id uuid not null,
  lat numeric(9,6) not null check (lat between -90 and 90),
  lng numeric(9,6) not null check (lng between -180 and 180),
  heading_deg smallint check (heading_deg between 0 and 359),
  speed_mph numeric(5,1) check (speed_mph between 0 and 150),
  -- Time of the fix; received_at is when the sync stored it.
  located_at timestamptz not null,
  received_at timestamptz not null default now(),
  location_label text check (length(location_label) <= 200),
  external_trailer_id text not null check (length(external_trailer_id) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trailer_positions_trailer_id_key unique (trailer_id),
  -- A cached point goes with its trailer (trailers are archived, not deleted, by the app).
  constraint trailer_positions_trailer_fk foreign key (organization_id, trailer_id)
    references public.trailers (organization_id, id) on delete cascade
);

create index trailer_positions_organization_id_idx on public.trailer_positions (organization_id);

create trigger trailer_positions_set_updated_at
  before update on public.trailer_positions
  for each row execute function public.set_updated_at();
create trigger trailer_positions_prevent_org_change
  before update on public.trailer_positions
  for each row execute function public.prevent_org_change();

-- ── 2. The checks and the writer ───────────────────────────────────────────

-- The first problem of one input row of upsert_trailer_positions (a field name), or null.
create or replace function public.telematics_trailer_position_problem(p_row jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return 'not an object';
  end if;
  if (p_row - array['trailer_id', 'lat', 'lng', 'heading_deg', 'speed_mph', 'located_at',
                    'location_label', 'external_trailer_id']) <> '{}'::jsonb then
    return 'unknown key';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'trailer_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(p_row ->> 'trailer_id', 'uuid') then
    return 'trailer_id';
  end if;
  if not public.telematics_json_number(p_row -> 'lat', -90, 90, false) then
    return 'lat';
  end if;
  if not public.telematics_json_number(p_row -> 'lng', -180, 180, false) then
    return 'lng';
  end if;
  if coalesce(pg_catalog.jsonb_typeof(p_row -> 'heading_deg'), 'null') <> 'null'
     and not public.telematics_json_number(p_row -> 'heading_deg', 0, 359, true) then
    return 'heading_deg';
  end if;
  if coalesce(pg_catalog.jsonb_typeof(p_row -> 'speed_mph'), 'null') <> 'null'
     and not public.telematics_json_number(p_row -> 'speed_mph', 0, 150, false) then
    return 'speed_mph';
  end if;
  if not public.telematics_json_instant(p_row -> 'located_at') then
    return 'located_at';
  end if;
  if coalesce(pg_catalog.jsonb_typeof(p_row -> 'location_label'), 'null') <> 'null'
     and (pg_catalog.jsonb_typeof(p_row -> 'location_label') <> 'string'
          or pg_catalog.length(p_row ->> 'location_label') > 200) then
    return 'location_label';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'external_trailer_id') is distinct from 'string'
     or pg_catalog.length(p_row ->> 'external_trailer_id') not between 1 and 64 then
    return 'external_trailer_id';
  end if;
  return null;
end;
$$;

-- Stores the latest fix of each trailer of room p_org from p_rows, a JSON array
-- of { trailer_id, lat, lng, located_at, external_trailer_id, heading_deg?,
-- speed_mph?, location_label? } (absent optional keys store null). Returns the
-- number of rows written: 0 when the room has no enabled connection; a row
-- older than the stored fix is skipped unless it names another provider
-- trailer than the stored one; of several rows of one trailer the latest
-- counts. Any malformed row (22023) or a trailer outside the room (23503)
-- aborts the whole call: nothing is written.
create or replace function public.upsert_trailer_positions(p_org uuid, p_rows jsonb)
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
    v_problem := public.telematics_trailer_position_problem(v_row);
    if v_problem is not null then
      raise exception 'invalid_rows: row %: %', v_i, v_problem using errcode = '22023';
    end if;
  end loop;

  -- Nothing for a room whose connection is absent or off, or whose room is
  -- archived. FOR SHARE: a concurrent disable or archive waits for this call,
  -- and no call starts writing after it commits.
  perform 1
     from public.telematics_connections c
     join public.organizations o on o.id = c.organization_id
    where c.organization_id = p_org and c.is_enabled and o.archived_at is null
      for share of c, o;
  if not found then
    return 0;
  end if;

  -- Every trailer must be of the room. Checked here and not left to the foreign
  -- key alone: on conflict the insert path (and its key check) is not taken.
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) e
     where not exists (select 1 from public.trailers t where t.organization_id = p_org and t.id = (e.value ->> 'trailer_id')::uuid)
  ) then
    raise exception 'trailer_positions_trailer_fk: a row names a trailer outside the room'
      using errcode = '23503', constraint = 'trailer_positions_trailer_fk';
  end if;

  insert into public.trailer_positions as tp (organization_id, trailer_id, lat, lng, heading_deg, speed_mph,
                                              located_at, received_at, location_label, external_trailer_id)
  select distinct on (r.trailer_id)
         p_org, r.trailer_id, r.lat, r.lng, r.heading_deg, r.speed_mph,
         r.located_at, pg_catalog.now(), r.location_label, r.external_trailer_id
    from (
      select (e.value ->> 'trailer_id')::uuid as trailer_id,
             (e.value ->> 'lat')::numeric as lat,
             (e.value ->> 'lng')::numeric as lng,
             -- Through numeric: the validator accepts a whole-valued decimal such as 359.0.
             (e.value ->> 'heading_deg')::numeric::smallint as heading_deg,
             (e.value ->> 'speed_mph')::numeric as speed_mph,
             (e.value ->> 'located_at')::timestamptz as located_at,
             e.value ->> 'location_label' as location_label,
             e.value ->> 'external_trailer_id' as external_trailer_id,
             e.ordinality as n
        from pg_catalog.jsonb_array_elements(p_rows) with ordinality e
    ) r
   order by r.trailer_id, r.located_at desc, r.n desc
  on conflict (trailer_id) do update set
    lat = excluded.lat,
    lng = excluded.lng,
    heading_deg = excluded.heading_deg,
    speed_mph = excluded.speed_mph,
    located_at = excluded.located_at,
    received_at = excluded.received_at,
    location_label = excluded.location_label,
    external_trailer_id = excluded.external_trailer_id
  -- An older fix never overwrites a newer one, unless it is of another provider
  -- trailer (a re-link); and never another room's row.
  where tp.organization_id = excluded.organization_id
    and (tp.located_at <= excluded.located_at
         or tp.external_trailer_id is distinct from excluded.external_trailer_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- For the settings screen (0009, 0017): the reset of a room's connection also
-- forgets the room's trailer points, which belonged to the old provider, base URL
-- or token. Exactly 0017's body, plus the trailer_positions delete.
create or replace function public.reset_telematics_sync(p_org uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.telematics_connections c
     set feed_cursor = null,
         retry_after = null,
         last_error = null,
         last_error_code = null,
         capabilities = null,
         last_attempt_at = null,
         sync_claim = null,
         sync_started_at = null,
         -- The automatic import's last check belonged to the old account: the next sweep checks the new one.
         auto_import_checked_at = null,
         auto_import_added = null,
         auto_import_error_code = null
   where c.organization_id = p_org;
  delete from public.truck_positions p where p.organization_id = p_org;
  delete from public.driver_hos h where h.organization_id = p_org;
  delete from public.trailer_positions t where t.organization_id = p_org;
$$;

revoke all on function public.telematics_trailer_position_problem(jsonb) from public, anon, authenticated;
revoke all on function public.upsert_trailer_positions(uuid, jsonb) from public, anon, authenticated;
-- The check is a pure function (no data access); the service role may call it to test input.
grant execute on function public.telematics_trailer_position_problem(jsonb) to service_role;
grant execute on function public.upsert_trailer_positions(uuid, jsonb) to service_role;
-- reset_telematics_sync keeps its 0009 rights (create or replace keeps them); stated again.
revoke all on function public.reset_telematics_sync(uuid) from public, anon, authenticated;
grant execute on function public.reset_telematics_sync(uuid) to service_role;

-- ── 3. Row level security, policy and privileges ───────────────────────────

alter table public.trailer_positions enable row level security;

-- Spec 10а.6: positions are seen by dispatch and by loads.
create policy "trailer_positions select" on public.trailer_positions
  for select to authenticated
  using (organization_id in (select public.module_org_ids('dispatch'))
         or organization_id in (select public.module_org_ids('loads')));

revoke all on table public.trailer_positions from public, anon, authenticated;
grant select on table public.trailer_positions to authenticated;
grant all on table public.trailer_positions to service_role;

-- ── 4. Self-test ───────────────────────────────────────────────────────────
-- Everything it writes is undone by a sentinel exception caught at the end.

do $$
declare
  v_org uuid;
  v_other uuid;
  v_bare uuid;
  v_trailer uuid;
  v_foreign uuid;
  v_reset_truck uuid;
  v_driver uuid;
  v_reset_driver uuid;
  v_dispatch uuid := pg_catalog.gen_random_uuid();
  v_loads uuid := pg_catalog.gen_random_uuid();
  v_none uuid := pg_catalog.gen_random_uuid();
  v_uid uuid;
  v_n int;
  v_count bigint;
  v_failed boolean;
  v_message text;
  v_row public.trailer_positions;
  v_role name := current_user;
  v_can_set boolean;
  v_now timestamptz := pg_catalog.now();
  -- ISO-8601 text of the instants, as JSON carries them.
  v_t0 text := pg_catalog.to_jsonb(pg_catalog.now() - interval '30 minutes') #>> '{}';
  v_t_old text := pg_catalog.to_jsonb(pg_catalog.now() - interval '40 minutes') #>> '{}';
  v_t_new text := pg_catalog.to_jsonb(pg_catalog.now() - interval '20 minutes') #>> '{}';
  v_t_ahead text := pg_catalog.to_jsonb(pg_catalog.now() + interval '10 minutes') #>> '{}';
begin
  -- Rights: only the service role writes; clients may only read.
  if has_function_privilege('anon', 'public.upsert_trailer_positions(uuid, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.upsert_trailer_positions(uuid, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.upsert_trailer_positions(uuid, jsonb)', 'execute') then
    raise exception '0036: wrong execute grants on upsert_trailer_positions';
  end if;
  if has_function_privilege('anon', 'public.telematics_trailer_position_problem(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.telematics_trailer_position_problem(jsonb)', 'execute') then
    raise exception '0036: a client may execute telematics_trailer_position_problem';
  end if;
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'upsert_trailer_positions') <> 1
     or not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'upsert_trailer_positions'
                     and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0036: upsert_trailer_positions is not one security definer function with search_path = ''''';
  end if;
  if has_table_privilege('anon', 'public.trailer_positions', 'select')
     or not has_table_privilege('authenticated', 'public.trailer_positions', 'select')
     or has_table_privilege('authenticated', 'public.trailer_positions', 'insert')
     or has_table_privilege('authenticated', 'public.trailer_positions', 'update')
     or has_table_privilege('authenticated', 'public.trailer_positions', 'delete') then
    raise exception '0036: wrong table privileges on trailer_positions';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.trailer_positions'::regclass) then
    raise exception '0036: row level security is off on trailer_positions';
  end if;

  begin
    insert into public.organizations (name) values ('0036 self-test') returning id into v_org;
    insert into public.organizations (name) values ('0036 self-test other') returning id into v_other;
    -- A room whose connection is absent, to see that it writes nothing.
    insert into public.organizations (name) values ('0036 self-test bare') returning id into v_bare;
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-T1') returning id into v_trailer;
    insert into public.trailers (organization_id, unit_number) values (v_other, 'ST-T2') returning id into v_foreign;
    insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);

    -- A write counts 1.
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 41.5, 'lng', -88.1, 'located_at', v_t0, 'external_trailer_id', 'tr-1',
      'speed_mph', 12.5, 'heading_deg', 359.0, 'location_label', 'Joliet, IL')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 1 or v_row.organization_id is distinct from v_org or v_row.lat is distinct from 41.5
       or v_row.heading_deg is distinct from 359::smallint or v_row.speed_mph is distinct from 12.5
       or v_row.location_label is distinct from 'Joliet, IL' or v_row.external_trailer_id is distinct from 'tr-1' then
      raise exception '0036 behaviour: the first fix was not stored (% rows)', v_n;
    end if;

    -- An older fix of the same trailer counts 0 and leaves the row.
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 40, 'lng', -88, 'located_at', v_t_old, 'external_trailer_id', 'tr-1')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 0 or v_row.lat is distinct from 41.5 or v_row.location_label is distinct from 'Joliet, IL' then
      raise exception '0036 behaviour: an older fix was written (% rows)', v_n;
    end if;

    -- An equal fix counts 1 (the later of two rows of one trailer wins within a call; absent optional keys store null).
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 41.6, 'lng', -88.2, 'located_at', v_t0, 'external_trailer_id', 'tr-1')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 1 or v_row.lat is distinct from 41.6 or v_row.speed_mph is not null or v_row.location_label is not null then
      raise exception '0036 behaviour: an equal fix was not stored (% rows)', v_n;
    end if;

    -- Of two rows of one trailer in one call the latest fix counts, one row written.
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 42, 'lng', -88, 'located_at', v_t_new, 'external_trailer_id', 'tr-1'),
      pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 43, 'lng', -88, 'located_at', v_t_old, 'external_trailer_id', 'tr-1')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 1 or v_row.lat is distinct from 42 then
      raise exception '0036 behaviour: of two rows the latest did not count (% rows)', v_n;
    end if;

    -- A row with another external_trailer_id and an OLDER fix counts 1 and replaces the point (a re-link).
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 41.9, 'lng', -87.9, 'located_at', v_t_old, 'external_trailer_id', 'tr-2')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 1 or v_row.lat is distinct from 41.9 or v_row.external_trailer_id is distinct from 'tr-2'
       or v_row.located_at is distinct from v_now - interval '40 minutes' then
      raise exception '0036 behaviour: a fix of another provider trailer did not replace the point (% rows)', v_n;
    end if;
    -- And the new vehicle's older fix is then skipped again.
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 10, 'lng', -80, 'located_at', v_t0, 'external_trailer_id', 'tr-2'),
      pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 11, 'lng', -80, 'located_at', v_t_old, 'external_trailer_id', 'tr-2')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 1 or v_row.lat is distinct from 10 then
      raise exception '0036 behaviour: the re-linked trailer''s newer fix was not stored (% rows)', v_n;
    end if;
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 12, 'lng', -80, 'located_at', v_t_old, 'external_trailer_id', 'tr-2')));
    select * into v_row from public.trailer_positions where trailer_id = v_trailer;
    if v_n is distinct from 0 or v_row.lat is distinct from 10 then
      raise exception '0036 behaviour: an older fix of the same provider trailer was written (% rows)', v_n;
    end if;

    -- A trailer of another room: the call is refused (23503) and the room's own row of the call is not written.
    begin
      v_failed := false;
      perform public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 5, 'lng', -80, 'located_at', v_t_new, 'external_trailer_id', 'tr-2'),
        pg_catalog.jsonb_build_object('trailer_id', v_foreign, 'lat', 5, 'lng', -80, 'located_at', v_t_new, 'external_trailer_id', 'tr-9')));
    exception when foreign_key_violation then
      v_failed := true;
    end;
    if not v_failed
       or (select p.lat from public.trailer_positions p where p.trailer_id = v_trailer) is distinct from 10
       or exists (select 1 from public.trailer_positions p where p.trailer_id = v_foreign) then
      raise exception '0036 behaviour: a row of another room was not refused whole';
    end if;

    -- Malformed rows are refused (22023, 'invalid_rows: row <n>: <field>') and nothing is written.
    declare
      v_case record;
    begin
      for v_case in select * from (values
          ('latitude 91', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 91, 'lng', -80,
              'located_at', v_t_new, 'external_trailer_id', 'tr-2')), 'invalid_rows: row 1: lat'),
          ('no located_at', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 5, 'lng', -80,
              'external_trailer_id', 'tr-2')), 'invalid_rows: row 1: located_at'),
          ('a fix 10 minutes ahead', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 5, 'lng', -80,
              'located_at', v_t_ahead, 'external_trailer_id', 'tr-2')), 'invalid_rows: row 1: located_at'),
          ('no external_trailer_id', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 5, 'lng', -80,
              'located_at', v_t_new)), 'invalid_rows: row 1: external_trailer_id'),
          ('a truck field', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 5, 'lng', -80,
              'located_at', v_t_new, 'external_trailer_id', 'tr-2', 'odometer_mi', 1)), 'invalid_rows: row 1: unknown key'),
          ('a bad second row', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('trailer_id', v_trailer, 'lat', 5, 'lng', -80,
              'located_at', v_t_new, 'external_trailer_id', 'tr-2'), 7), 'invalid_rows: row 2: not an object'),
          ('not an array', pg_catalog.jsonb_build_object('trailer_id', v_trailer), 'invalid_rows: an array is required')
        ) c (label, rows, says) loop
        v_failed := false;
        v_message := null;
        begin
          perform public.upsert_trailer_positions(v_org, v_case.rows);
        exception when sqlstate '22023' then
          v_failed := true;
          v_message := sqlerrm;
        end;
        if not v_failed or v_message is distinct from v_case.says then
          raise exception '0036 behaviour: % gave %', v_case.label, coalesce(v_message, 'no refusal');
        end if;
      end loop;
    end;
    begin
      v_failed := false;
      perform public.upsert_trailer_positions(null, '[]'::jsonb);
    exception when sqlstate '22023' then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0036 behaviour: a call without a room was accepted';
    end if;
    if (select p.lat from public.trailer_positions p where p.trailer_id = v_trailer) is distinct from 10 then
      raise exception '0036 behaviour: a refused call wrote';
    end if;

    -- A room without an enabled connection writes 0: absent, off, archived.
    insert into public.trailers (organization_id, unit_number) values (v_bare, 'ST-T3') returning id into v_uid;
    v_n := public.upsert_trailer_positions(v_bare, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_uid, 'lat', 5, 'lng', -80, 'located_at', v_t0, 'external_trailer_id', 'tr-3')));
    if v_n is distinct from 0 or exists (select 1 from public.trailer_positions p where p.trailer_id = v_uid) then
      raise exception '0036 behaviour: wrote for a room without a connection';
    end if;
    update public.telematics_connections set is_enabled = false where organization_id = v_org;
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 1, 'lng', -80, 'located_at', v_t0, 'external_trailer_id', 'tr-2')));
    if v_n is distinct from 0 or (select p.lat from public.trailer_positions p where p.trailer_id = v_trailer) is distinct from 10 then
      raise exception '0036 behaviour: wrote for a disabled connection';
    end if;
    update public.telematics_connections set is_enabled = true where organization_id = v_org;
    update public.organizations set archived_at = v_now where id = v_org;
    v_n := public.upsert_trailer_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'trailer_id', v_trailer, 'lat', 1, 'lng', -80, 'located_at', v_t0, 'external_trailer_id', 'tr-2')));
    if v_n is distinct from 0 or (select p.lat from public.trailer_positions p where p.trailer_id = v_trailer) is distinct from 10 then
      raise exception '0036 behaviour: wrote for an archived room';
    end if;
    update public.organizations set archived_at = null where id = v_org;

    -- Reads as a member: a dispatch member and a loads member read the room's row, a member with neither
    -- reads none, and no one (not even the dispatch member) can write. Needs accounts and sessions, which
    -- only a role that passes their row security may create (as in 0035; qa:rls covers it otherwise).
    if has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.sessions', 'insert')
       and coalesce((select r.rolbypassrls or r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false) then
      insert into auth.users (id, email, raw_user_meta_data) values
        (v_dispatch, '0036-dispatch-' || v_dispatch::text || '@example.invalid', '{"full_name": "Self-test Dispatch"}'::jsonb),
        (v_loads, '0036-loads-' || v_loads::text || '@example.invalid', '{"full_name": "Self-test Loads"}'::jsonb),
        (v_none, '0036-none-' || v_none::text || '@example.invalid', '{"full_name": "Self-test None"}'::jsonb);
      insert into auth.sessions (id, user_id) values (v_dispatch, v_dispatch), (v_loads, v_loads), (v_none, v_none);
      insert into public.organization_members (organization_id, user_id, is_owner, module_access) values
        (v_org, v_dispatch, false, '{"dispatch": "view"}'::jsonb),
        (v_org, v_loads, false, '{"loads": "view"}'::jsonb),
        (v_org, v_none, false, '{"trailers": "edit"}'::jsonb);
      if pg_catalog.current_setting('server_version_num')::int >= 160000 then
        v_can_set := pg_has_role(session_user, 'authenticated', 'SET');
      else
        v_can_set := pg_has_role(session_user, 'authenticated', 'MEMBER');
      end if;
      if not v_can_set then
        raise warning '0036: % cannot set role authenticated; the member reads of trailer_positions are skipped (qa:rls covers them)', session_user;
      else
        for v_uid, v_count in select * from (values (v_dispatch, 1::bigint), (v_loads, 1::bigint), (v_none, 0::bigint)) c (uid, want) loop
          perform pg_catalog.set_config('request.jwt.claims',
            pg_catalog.json_build_object('sub', v_uid, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_uid)::text, true);
          if public.verified_uid() is distinct from v_uid then
            raise exception '0036 behaviour: could not sign in as %', v_uid;
          end if;
          set local role authenticated;
          select pg_catalog.count(*) into v_n from public.trailer_positions;
          begin
            v_failed := false;
            insert into public.trailer_positions (organization_id, trailer_id, lat, lng, located_at, external_trailer_id)
              values (v_org, v_foreign, 1, 1, v_now, 'x');
          exception when insufficient_privilege then
            v_failed := true;
          end;
          execute pg_catalog.format('set local role %I', v_role);
          if v_n::bigint is distinct from v_count then
            raise exception '0036 behaviour: member % read % rows instead of %', v_uid, v_n, v_count;
          end if;
          if not v_failed then
            raise exception '0036 behaviour: a client could insert into trailer_positions';
          end if;
        end loop;
        if current_user is distinct from v_role then
          raise exception '0036 behaviour: the member reads left the role % instead of %', current_user, v_role;
        end if;
      end if;
      perform pg_catalog.set_config('request.jwt.claims', '', true);
    else
      raise warning '0036: % cannot write auth.users and auth.sessions past their RLS; the member reads are skipped (qa:rls covers them)', current_user;
    end if;

    -- The reset of a room's connection drops its trailer points (and, as before, its truck positions and
    -- hours) and nothing of another room.
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-R1') returning id into v_uid;
    insert into public.trucks (organization_id, unit_number) values (v_other, 'ST-R2') returning id into v_reset_truck;
    insert into public.truck_positions (organization_id, truck_id, lat, lng, located_at, external_vehicle_id)
      values (v_org, v_uid, 41.5, -88.1, v_now, 'r-1'), (v_other, v_reset_truck, 41.5, -88.1, v_now, 'r-2');
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status)
      values (v_org, 'ST-D1', 'Tess', 'Morrow', 'active') returning id into v_driver;
    insert into public.drivers (organization_id, driver_number, first_name, last_name, status)
      values (v_other, 'ST-D2', 'Tess', 'Morrow', 'active') returning id into v_reset_driver;
    insert into public.driver_hos (organization_id, driver_id, duty_status, captured_at)
      values (v_org, v_driver, 'off_duty', v_now), (v_other, v_reset_driver, 'off_duty', v_now);
    insert into public.trailer_positions (organization_id, trailer_id, lat, lng, located_at, external_trailer_id)
      values (v_other, v_foreign, 41.5, -88.1, v_now, 'r-3');
    if (select pg_catalog.count(*) from public.trailer_positions p where p.organization_id = v_org) <> 1 then
      raise exception '0036 behaviour: the reset test needs a trailer point in its room';
    end if;
    perform public.reset_telematics_sync(v_org);
    if exists (select 1 from public.trailer_positions p where p.organization_id = v_org)
       or exists (select 1 from public.truck_positions p where p.organization_id = v_org)
       or exists (select 1 from public.driver_hos h where h.organization_id = v_org) then
      raise exception '0036 behaviour: reset_telematics_sync kept the room''s trailer points, positions or hours';
    end if;
    if (select pg_catalog.count(*) from public.trailer_positions p where p.organization_id = v_other) <> 1
       or (select pg_catalog.count(*) from public.truck_positions p where p.organization_id = v_other) <> 1
       or (select pg_catalog.count(*) from public.driver_hos h where h.organization_id = v_other) <> 1 then
      raise exception '0036 behaviour: reset_telematics_sync touched another room';
    end if;
    if has_function_privilege('anon', 'public.reset_telematics_sync(uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.reset_telematics_sync(uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.reset_telematics_sync(uuid)', 'execute') then
      raise exception '0036: wrong execute grants on reset_telematics_sync';
    end if;

    raise exception '0036 self-test: undo';
  exception when raise_exception then
    if sqlerrm is distinct from '0036 self-test: undo' then
      raise;
    end if;
  end;

  -- Nothing is left behind.
  if current_user is distinct from v_role then
    raise exception '0036: the self-test left the role % instead of %', current_user, v_role;
  end if;
  if exists (select 1 from public.organizations o where o.id in (v_org, v_other, v_bare))
     or exists (select 1 from auth.users u where u.id in (v_dispatch, v_loads, v_none))
     or exists (select 1 from auth.sessions s where s.user_id in (v_dispatch, v_loads, v_none))
     or coalesce(pg_catalog.current_setting('request.jwt.claims', true), '') <> '' then
    raise exception '0036: the self-test left something behind';
  end if;
end $$;

commit;
