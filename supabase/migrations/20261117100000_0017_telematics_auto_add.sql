-- 0017. Telematics: "Add new vehicles automatically", and the truck's plate on
-- the live map.
--
-- Applies on top of 0001–0016 (0009 created telematics_connections, the sync
-- functions and live_truck_list; it is not edited).
--
-- 1. telematics_connections.auto_import (boolean, default false: every existing
--    connection starts with it off; no backfill) — written by room admins like
--    is_enabled (the same update policy: admin_org_ids()). With it on, the
--    sweep adds the provider's new vehicles as trucks at most once per 15
--    minutes (src/lib/telematics/auto-import.ts), with the rules of "Add N
--    trucks". Its last check: auto_import_checked_at (the claim),
--    auto_import_added, auto_import_error_code — readable by clients (admin:
--    view), written only by the service role. All null on existing rows.
-- 2. Three service-only definer functions: claim_telematics_auto_import,
--    telematics_import_truck, finish_telematics_auto_import; and
--    reset_telematics_sync (replaced) also forgets the last check.
-- 3. live_truck_list gains trucks.plate_number as its LAST column (create or
--    replace view can only append), with the same owner-rights gate as in 0009.
--
-- Audit: a truck the sweep adds gets its own create row, actor null, payload
-- {"source": "auto_import"}; a check that added trucks or filled plates writes
-- one import_trucks row on the room (actor null, counts and truck ids). A check
-- that changed nothing writes no audit row.

begin;

-- ── 1. Columns and privileges ───────────────────────────────────────────────

alter table public.telematics_connections
  -- "Add new vehicles automatically" (Settings › Telematics).
  add column auto_import boolean not null default false,
  -- The last automatic check: its claim (when it started), the trucks it added,
  -- its failure code (the sync's list of codes). Null until the first check.
  add column auto_import_checked_at timestamptz,
  add column auto_import_added integer check (auto_import_added >= 0),
  add column auto_import_error_code text check (auto_import_error_code in (
    'auth', 'licence', 'rate_limited', 'unavailable', 'bad_response', 'no_token', 'internal'
  ));

grant select (auto_import, auto_import_checked_at, auto_import_added, auto_import_error_code)
  on table public.telematics_connections to authenticated;
grant insert (auto_import) on table public.telematics_connections to authenticated;
grant update (auto_import) on table public.telematics_connections to authenticated;

-- Turning the automatic import on makes the sweep create trucks, so a signed-in
-- user may do it only with trucks: edit in that room, the right the "Add trucks"
-- button needs (admin: edit alone edits the rest of the connection). Leaving it
-- on, turning it off, and the service role (no signed-in user) are not checked.
create or replace function public.guard_telematics_auto_import()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.auto_import
     and (tg_op = 'INSERT' or old.auto_import is distinct from new.auto_import)
     and public.verified_uid() is not null
     and not (new.organization_id in (select public.edit_org_ids('trucks'))) then
    raise exception 'auto_import_needs_trucks_edit' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_telematics_auto_import() from public, anon, authenticated;

create trigger telematics_connections_guard_auto_import
  before insert or update of auto_import on public.telematics_connections
  for each row execute function public.guard_telematics_auto_import();

-- ── 2. The live view: the truck's plate ─────────────────────────────────────
-- The body of 0009 unchanged, plate_number appended. Its grants stay (create or
-- replace keeps them); they are stated again below for clarity.

create or replace view public.live_truck_list with (security_invoker = false, security_barrier = true) as
select
  t.id as truck_id,
  t.organization_id,
  t.unit_number,
  t.status as truck_status,
  a.driver_id,
  d.first_name || ' ' || d.last_name as driver_name,
  al.id as active_load_id,
  -- Spec 10а.5: free = active truck with a driver and no active load.
  (t.status = 'active' and a.driver_id is not null and al.id is null) as is_free,
  p.lat,
  p.lng,
  p.heading_deg,
  p.speed_mph,
  p.located_at,
  p.location_label,
  h.duty_status,
  h.drive_remaining_min,
  h.shift_remaining_min,
  h.cycle_remaining_min,
  h.captured_at as hos_captured_at,
  -- New in 0017, last (create or replace view only appends columns): the live
  -- map names a truck by its plate, the unit number when it has none.
  t.plate_number
from public.trucks t
left join public.equipment_assignments a
  on a.organization_id = t.organization_id and a.truck_id = t.id
 and a.asset_type = 'truck' and a.ended_at is null
left join public.drivers d
  on d.organization_id = t.organization_id and d.id = a.driver_id
left join lateral (
  select l.id
    from public.loads l
    left join lateral (
      select s.appointment_start
        from public.load_stops s
       where s.organization_id = l.organization_id and s.load_id = l.id and s.stop_type = 'pickup'
       order by s.sequence
       limit 1
    ) fp on true
   where l.organization_id = t.organization_id and l.truck_id = t.id and l.archived_at is null
     and l.status in ('assigned', 'en_route_to_shipper', 'at_shipper', 'loaded', 'en_route_to_receiver', 'at_receiver')
   order by (l.status = 'assigned'), fp.appointment_start asc nulls last, l.id
   limit 1
) al on true
left join public.truck_positions p
  on p.organization_id = t.organization_id and p.truck_id = t.id
left join public.driver_hos h
  on h.organization_id = t.organization_id and h.driver_id = a.driver_id
where t.archived_at is null
  and t.organization_id in (select public.module_org_ids('dispatch'));

revoke all on table public.live_truck_list from public, anon, authenticated;
grant select on table public.live_truck_list to authenticated;
grant select on table public.live_truck_list to service_role;

-- ── 3. Functions ────────────────────────────────────────────────────────────

-- For the settings screen (see 0009): now also forgets the automatic import's
-- last check, which belonged to the old provider, base URL or token.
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
$$;

-- ── "Add new vehicles automatically" ───────────────────────────────────────
-- The sweep (src/lib/telematics/auto-import.ts) checks a room whose switch is on
-- at most once per 15 minutes, with the vehicle list its sync has just read
-- (no extra provider call). The check is claimed here: the claim is the new
-- auto_import_checked_at, so of two concurrent sweeps exactly one wins (the
-- second waits for the row lock, re-reads it and no longer matches). Each new
-- truck is written by telematics_import_truck under that claim; the check ends
-- with finish_telematics_auto_import, which fills empty plates of linked trucks,
-- stores the result and audits it (actor null: the system). A reset or a new
-- claim makes the old claim stale; a stale claim writes nothing. Samsara only:
-- the simulator's vehicles are the room's own trucks, there is nothing to add.

-- The claim of room p_org's automatic check, or null when it is not due.
create or replace function public.claim_telematics_auto_import(p_org uuid)
returns timestamptz
language sql
volatile
security definer
set search_path = ''
as $$
  update public.telematics_connections c
     set auto_import_checked_at = pg_catalog.now(),
         -- The new check's result is unknown until it finishes.
         auto_import_added = null,
         auto_import_error_code = null
   where c.organization_id = p_org
     and c.is_enabled
     and c.auto_import
     and c.provider = 'samsara'
     and exists (select 1 from public.organizations o where o.id = p_org and o.archived_at is null)
     and (c.auto_import_checked_at is null or c.auto_import_checked_at <= pg_catalog.now() - interval '15 minutes')
  returning c.auto_import_checked_at;
$$;

-- One truck of the check holding claim p_claim of room p_org, from the values of
-- plannedTruckValues (src/lib/telematics/fleet-import.ts; status always active,
-- ownership the table's default). {"status": "created", "id": …}; "taken" when a
-- unit number, VIN or vehicle id another truck took meanwhile refuses it (unique
-- index); "invalid" for a value the table refuses; "stale" (nothing written)
-- when the claim is no longer the room's, the switch is off or the room archived.
-- A created truck gets its own audit row (create, actor null) in the same call.
create or replace function public.telematics_import_truck(p_org uuid, p_claim timestamptz, p_row jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_claim is null or not exists (
    select 1 from public.telematics_connections c
     where c.organization_id = p_org and c.auto_import_checked_at = p_claim and c.is_enabled and c.auto_import
       and exists (select 1 from public.organizations o where o.id = p_org and o.archived_at is null)
  ) then
    return pg_catalog.jsonb_build_object('status', 'stale');
  end if;
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return pg_catalog.jsonb_build_object('status', 'invalid');
  end if;
  begin
    insert into public.trucks (organization_id, unit_number, status, vin, make, model, year, plate_number, external_vehicle_id, notes)
    values (p_org, p_row ->> 'unit_number', 'active', p_row ->> 'vin', p_row ->> 'make', p_row ->> 'model',
            (p_row ->> 'year')::integer, p_row ->> 'plate_number', p_row ->> 'external_vehicle_id', p_row ->> 'notes')
    returning id into v_id;
  exception
    when unique_violation then
      return pg_catalog.jsonb_build_object('status', 'taken');
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      return pg_catalog.jsonb_build_object('status', 'invalid');
  end;
  -- The truck's own history row, in the same transaction: no truck is ever added unrecorded.
  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (p_org, 'truck', v_id, 'create', null, '{"source": "auto_import"}'::jsonb);
  return pg_catalog.jsonb_build_object('status', 'created', 'id', v_id);
end;
$$;

-- Ends the check holding claim p_claim of room p_org. Fills the plate of each
-- p_plates element ({"truck_id", "plate"}) on that truck of the room when it is
-- linked to a vehicle, not archived and its plate is empty (a typed plate is
-- never overwritten; the plate state is left as it is). Stores the trucks added
-- (those of p_truck_ids that are trucks of the room) and the failure code (one
-- of the checked list, else 'internal'; null for success). When it added a
-- truck or filled a plate it writes one audit row, actor null: import_trucks
-- on the room ({"source": "auto_import", counts, truck ids}; each new truck has
-- its own create row already). No audit row when nothing changed.
-- Returns the plates filled, or null (nothing written) for a stale claim.
create or replace function public.finish_telematics_auto_import(
  p_org uuid,
  p_claim timestamptz,
  p_code text,
  p_truck_ids uuid[],
  p_skipped integer,
  p_plates jsonb
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_code text := case
    when p_code is null then null
    when p_code in ('auth', 'licence', 'rate_limited', 'unavailable', 'bad_response', 'no_token', 'internal') then p_code
    else 'internal' end;
  v_conn uuid;
  v_created uuid[];
  v_plated integer;
begin
  if p_claim is null then
    return null;
  end if;
  select c.id into v_conn
    from public.telematics_connections c
   where c.organization_id = p_org and c.auto_import_checked_at = p_claim
   for update;
  if v_conn is null then
    return null;
  end if;

  select coalesce(pg_catalog.array_agg(t.id order by t.id), '{}'::uuid[]) into v_created
    from public.trucks t
   where t.organization_id = p_org and t.id = any (coalesce(p_truck_ids, '{}'::uuid[]));

  with wanted as (
    select distinct on (e ->> 'truck_id') (e ->> 'truck_id')::uuid as truck_id, pg_catalog.btrim(e ->> 'plate') as plate
      from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(p_plates) = 'array' then p_plates else '[]'::jsonb end) e
     where pg_catalog.jsonb_typeof(e) = 'object'
       and (e ->> 'truck_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       and pg_catalog.jsonb_typeof(e -> 'plate') = 'string'
     order by e ->> 'truck_id'
  ), filled as (
    update public.trucks t
       set plate_number = w.plate
      from wanted w
     where t.organization_id = p_org
       and t.id = w.truck_id
       and t.archived_at is null
       and coalesce(pg_catalog.btrim(t.external_vehicle_id), '') <> ''
       and coalesce(pg_catalog.btrim(t.plate_number), '') = ''
       and pg_catalog.length(w.plate) between 1 and 12
       and w.plate !~ '[[:cntrl:]]'
    returning t.id
  )
  select pg_catalog.count(*)::integer into v_plated from filled;

  update public.telematics_connections c
     set auto_import_added = pg_catalog.cardinality(v_created),
         auto_import_error_code = v_code
   where c.id = v_conn;

  if pg_catalog.cardinality(v_created) > 0 or v_plated > 0 then
    insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
    values (p_org, 'telematics_connection', p_org, 'import_trucks', null, pg_catalog.jsonb_build_object(
      'source', 'auto_import',
      'created', pg_catalog.cardinality(v_created),
      'skipped', greatest(coalesce(p_skipped, 0), 0),
      'plates_filled', v_plated,
      'truck_ids', pg_catalog.to_jsonb(v_created)));
  end if;
  return v_plated;
end;
$$;


-- reset_telematics_sync keeps its 0009 rights (create or replace keeps them); stated again.
revoke all on function public.reset_telematics_sync(uuid) from public, anon, authenticated;
grant execute on function public.reset_telematics_sync(uuid) to service_role;
revoke all on function public.claim_telematics_auto_import(uuid) from public, anon, authenticated;
revoke all on function public.telematics_import_truck(uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.finish_telematics_auto_import(uuid, timestamptz, text, uuid[], integer, jsonb) from public, anon, authenticated;
grant execute on function public.claim_telematics_auto_import(uuid) to service_role;
grant execute on function public.telematics_import_truck(uuid, timestamptz, jsonb) to service_role;
grant execute on function public.finish_telematics_auto_import(uuid, timestamptz, text, uuid[], integer, jsonb) to service_role;

-- ── 4. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_truck uuid;
  v_other uuid;
  v_other_truck uuid;
  v_n int;
  v_row record;
  v_t timestamptz;
  v_j jsonb;
begin
  -- Functions: no client executes them; the service role does; definer with an empty search_path.
  foreach t in array array['public.claim_telematics_auto_import(uuid)', 'public.telematics_import_truck(uuid, timestamptz, jsonb)',
                           'public.finish_telematics_auto_import(uuid, timestamptz, text, uuid[], integer, jsonb)',
                           'public.reset_telematics_sync(uuid)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute')
       or has_function_privilege('public', t, 'execute') then
      raise exception '0017: a client role may execute %', t;
    end if;
    if not has_function_privilege('service_role', t, 'execute') then
      raise exception '0017: service_role cannot execute %', t;
    end if;
    if not exists (select 1 from pg_proc p where p.oid = t::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0017: % must be security definer with search_path = ''''', t;
    end if;
  end loop;

  -- Columns: clients read all four and write auto_import only.
  foreach r in array array['auto_import', 'auto_import_checked_at', 'auto_import_added', 'auto_import_error_code'] loop
    if not has_column_privilege('authenticated', 'public.telematics_connections', r, 'select') then
      raise exception '0017: authenticated cannot read telematics_connections.%', r;
    end if;
    if has_column_privilege('anon', 'public.telematics_connections', r, 'select,insert,update') then
      raise exception '0017: anon has a privilege on telematics_connections.%', r;
    end if;
  end loop;
  foreach r in array array['auto_import_checked_at', 'auto_import_added', 'auto_import_error_code'] loop
    if has_column_privilege('authenticated', 'public.telematics_connections', r, 'insert,update') then
      raise exception '0017: authenticated may write telematics_connections.%', r;
    end if;
  end loop;
  if not (has_column_privilege('authenticated', 'public.telematics_connections', 'auto_import', 'insert')
          and has_column_privilege('authenticated', 'public.telematics_connections', 'auto_import', 'update')) then
    raise exception '0017: authenticated cannot write telematics_connections.auto_import';
  end if;
  -- The view keeps its gate and its rights.
  if not exists (
    select 1 from pg_class c
     where c.oid = 'public.live_truck_list'::regclass and c.relkind = 'v'
       and 'security_barrier=true' = any (c.reloptions) and 'security_invoker=false' = any (c.reloptions)
  ) or has_table_privilege('anon', 'public.live_truck_list', 'select')
    or has_table_privilege('authenticated', 'public.live_truck_list', 'insert,update,delete')
    or not has_column_privilege('authenticated', 'public.live_truck_list', 'plate_number', 'select') then
    raise exception '0017: live_truck_list lost its gate or its rights';
  end if;

  -- Behaviour, in throwaway rooms (deleted at the end).
  insert into public.organizations (name) values ('0017 auto import self-test') returning id into v_org;
  insert into public.organizations (name) values ('0017 auto import self-test other room') returning id into v_other;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'SYNCTEST1') returning id into v_truck;
  insert into public.trucks (organization_id, unit_number) values (v_other, 'SYNCTEST2') returning id into v_other_truck;
  insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);
  if (select c.auto_import from public.telematics_connections c where c.organization_id = v_org) then
    raise exception '0017: a new connection has auto_import on';
  end if;

  -- The automatic import: one claim per 15 minutes, Samsara only, trucks only under the claim,
  -- a plate filled only where it is empty, audited with no actor only when something changed.
  if public.claim_telematics_auto_import(v_org) is not null then
    raise exception '0017: an automatic import was claimed with the switch off';
  end if;
  update public.telematics_connections set auto_import = true where organization_id = v_org;
  if public.claim_telematics_auto_import(v_org) is not null then
    raise exception '0017: an automatic import was claimed for the simulator';
  end if;
  update public.telematics_connections set provider = 'samsara' where organization_id = v_org;
  v_t := public.claim_telematics_auto_import(v_org);
  if v_t is null or public.claim_telematics_auto_import(v_org) is not null then
    raise exception '0017: the automatic import claim is not exclusive';
  end if;
  v_j := public.telematics_import_truck(v_org, v_t,
    '{"unit_number": "AUTOTEST1", "status": "active", "external_vehicle_id": "auto-1", "plate_number": "AT 1", "year": null, "notes": "Provider name: AUTOTEST1"}');
  if v_j ->> 'status' <> 'created'
     or public.telematics_import_truck(v_org, v_t, '{"unit_number": "AUTOTEST1", "external_vehicle_id": "auto-2"}') ->> 'status' <> 'taken'
     or public.telematics_import_truck(v_org, v_t, '{"unit_number": "bad unit", "external_vehicle_id": "auto-3"}') ->> 'status' <> 'invalid'
     or public.telematics_import_truck(v_org, v_t - interval '1 second', '{"unit_number": "AUTOTEST2"}') ->> 'status' <> 'stale' then
    raise exception '0017: telematics_import_truck is wrong: %', v_j;
  end if;
  update public.trucks set external_vehicle_id = 'st1' where id = v_truck;
  v_n := public.finish_telematics_auto_import(v_org, v_t, null, array[(v_j ->> 'id')::uuid, v_other_truck], 2,
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'plate', 'ST 1'),
                                 pg_catalog.jsonb_build_object('truck_id', v_j ->> 'id', 'plate', 'OTHER')));
  select * into v_row from public.telematics_connections c where c.organization_id = v_org;
  if v_n <> 1 or v_row.auto_import_added <> 1 or v_row.auto_import_error_code is not null
     or (select t.plate_number from public.trucks t where t.id = v_truck) <> 'ST 1'
     or (select t.plate_number from public.trucks t where t.id = (v_j ->> 'id')::uuid) <> 'AT 1'
     or (select pg_catalog.count(*) from public.audit_log a where a.organization_id = v_org and a.actor_id is null and a.action = 'import_trucks'
           and a.payload ->> 'source' = 'auto_import' and a.payload ->> 'created' = '1' and a.payload ->> 'plates_filled' = '1') <> 1
     or (select pg_catalog.count(*) from public.audit_log a where a.organization_id = v_org and a.entity_id = (v_j ->> 'id')::uuid and a.action = 'create') <> 1 then
    raise exception '0017: finish_telematics_auto_import is wrong';
  end if;
  -- A stale claim writes nothing; a finish that changed nothing writes no audit row.
  if public.finish_telematics_auto_import(v_org, v_t - interval '1 second', 'auth', null, 0, null) is not null then
    raise exception '0017: a stale automatic import finish changed the row';
  end if;
  update public.telematics_connections set auto_import_checked_at = pg_catalog.now() - interval '16 minutes' where organization_id = v_org;
  v_t := public.claim_telematics_auto_import(v_org);
  if public.finish_telematics_auto_import(v_org, v_t, 'unavailable', '{}', 3, '[]') <> 0
     or (select pg_catalog.count(*) from public.audit_log a where a.organization_id = v_org and a.action = 'import_trucks') <> 1
     or (select c.auto_import_error_code from public.telematics_connections c where c.organization_id = v_org) <> 'unavailable' then
    raise exception '0017: a failed automatic import with nothing added is recorded wrong';
  end if;
  perform public.reset_telematics_sync(v_org);
  if (select c.auto_import_checked_at from public.telematics_connections c where c.organization_id = v_org) is not null then
    raise exception '0017: reset_telematics_sync kept the automatic import check';
  end if;

  delete from public.organizations where id in (v_org, v_other);
end $$;

commit;
