-- 0037. The last road-facing camera still of each truck (feedback item 1, phase D):
-- the live map's unit card shows the still the truck's dashcam took at the start or
-- end of a trip (Samsara: /cameras/media, trigger reasons tripStartStill and
-- tripEndStill). One row per truck: the latest still.
--
-- The provider's link is a bearer address: anyone holding it reads the picture.
-- It is kept out of client reach altogether. authenticated holds select on every
-- column EXCEPT url (a column grant, not a view), so a client's select of url, or
-- of *, is refused (42501) and the TMS server reads it with the service role and
-- serves the picture itself. The sibling columns (kind, taken_at, url_expires_at)
-- are what the card needs to decide whether a still is shown.
--
-- Readers: as truck_positions, dispatch:view or loads:view. Writer:
-- upsert_truck_camera_stills(), service role only, under the rules of
-- upsert_truck_positions: room required; an array of at most 5000 rows; any
-- malformed row aborts the call before anything is written (22023
-- 'invalid_rows: row <n>: <field>'); nothing for a room whose connection is
-- absent or off or whose room is archived (0 rows); a row naming a truck outside
-- the room aborts the call (23503); of several rows of one truck the latest
-- taken_at counts. No client insert, update or delete.
--
-- A still replaces the stored one when it was taken later, or at the same instant
-- with a later link expiry (the provider re-issued the link), or when it names
-- another provider vehicle (external_vehicle_id changes, as after a TMS truck is
-- linked to another Samsara vehicle) even when it is older: the stored still then
-- belongs to the previous vehicle. A link is either
-- https://... or exactly 'sim:camera-still' (the simulator's marker).
--
-- reset_telematics_sync (settings: a changed provider, base URL or token) is
-- replaced with 0036's body plus a delete of the room's stills.

begin;

-- ── 1. The table ───────────────────────────────────────────────────────────

create table public.truck_camera_stills (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  truck_id uuid not null,
  external_vehicle_id text not null check (length(external_vehicle_id) between 1 and 64),
  kind text not null check (kind in ('trip_start', 'trip_end')),
  -- Time the camera took the still; received_at is when the sync stored it.
  taken_at timestamptz not null,
  -- The provider's link. Never readable by a client (column grants below).
  url text not null check (length(url) between 1 and 4096),
  url_expires_at timestamptz not null,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint truck_camera_stills_truck_id_key unique (truck_id),
  -- A second layer under the writer's row checks: the server fetches whatever is stored.
  constraint truck_camera_stills_url_scheme check (url ~ '^https://' or url = 'sim:camera-still'),
  constraint truck_camera_stills_expiry_after_taken check (url_expires_at > taken_at),
  -- A cached still goes with its truck (trucks are archived, not deleted, by the app).
  constraint truck_camera_stills_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id) on delete cascade
);

create index truck_camera_stills_organization_id_idx on public.truck_camera_stills (organization_id);

create trigger truck_camera_stills_set_updated_at
  before update on public.truck_camera_stills
  for each row execute function public.set_updated_at();
create trigger truck_camera_stills_prevent_org_change
  before update on public.truck_camera_stills
  for each row execute function public.prevent_org_change();

-- ── 2. The check and the writer ────────────────────────────────────────────

-- The first problem of one input row of upsert_truck_camera_stills (a field name), or null.
-- taken_at follows the shared instant rule (from 2000, at most 5 minutes ahead);
-- url_expires_at is a future instant, so it has its own bounds (from 2000, at most 31 days ahead).
create or replace function public.telematics_camera_still_problem(p_row jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v text;
  v_taken timestamptz;
  v_expires timestamptz;
begin
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return 'not an object';
  end if;
  if (p_row - array['truck_id', 'external_vehicle_id', 'kind', 'taken_at', 'url', 'url_expires_at']) <> '{}'::jsonb then
    return 'unknown key';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'truck_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(p_row ->> 'truck_id', 'uuid') then
    return 'truck_id';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'external_vehicle_id') is distinct from 'string'
     or pg_catalog.length(p_row ->> 'external_vehicle_id') not between 1 and 64 then
    return 'external_vehicle_id';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'kind') is distinct from 'string'
     or (p_row ->> 'kind') not in ('trip_start', 'trip_end') then
    return 'kind';
  end if;
  if not public.telematics_json_instant(p_row -> 'taken_at') then
    return 'taken_at';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'url') is distinct from 'string'
     or pg_catalog.length(p_row ->> 'url') not between 1 and 4096
     or not ((p_row ->> 'url') ~ '^https://[^[:space:]]+$' or (p_row ->> 'url') = 'sim:camera-still') then
    return 'url';
  end if;
  v := p_row #>> '{url_expires_at}';
  if pg_catalog.jsonb_typeof(p_row -> 'url_expires_at') is distinct from 'string'
     or v !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$'
     or not pg_catalog.pg_input_is_valid(v, 'timestamptz') then
    return 'url_expires_at';
  end if;
  v_expires := v::timestamptz;
  v_taken := (p_row ->> 'taken_at')::timestamptz;
  if v_expires < '2000-01-01T00:00:00Z'::timestamptz
     or v_expires > pg_catalog.now() + interval '31 days'
     or v_expires <= v_taken then
    return 'url_expires_at';
  end if;
  return null;
end;
$$;

-- Stores the latest still of each truck of room p_org from p_rows, a JSON array
-- of { truck_id, external_vehicle_id, kind, taken_at, url, url_expires_at }.
-- Returns the number of rows written: 0 when the room has no enabled connection;
-- a row taken before the stored still, or at the same instant without a later
-- expiry, is skipped; of several rows of one truck the latest taken_at counts.
-- Any malformed row (22023) or a truck outside the room (23503) aborts the whole
-- call: nothing is written.
create or replace function public.upsert_truck_camera_stills(p_org uuid, p_rows jsonb)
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
    v_problem := public.telematics_camera_still_problem(v_row);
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

  -- Every truck must be of the room. Checked here and not left to the foreign
  -- key alone: on conflict the insert path (and its key check) is not taken.
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) e
     where not exists (select 1 from public.trucks t where t.organization_id = p_org and t.id = (e.value ->> 'truck_id')::uuid)
  ) then
    raise exception 'truck_camera_stills_truck_fk: a row names a truck outside the room'
      using errcode = '23503', constraint = 'truck_camera_stills_truck_fk';
  end if;

  insert into public.truck_camera_stills as s (organization_id, truck_id, external_vehicle_id, kind,
                                               taken_at, url, url_expires_at, received_at)
  select distinct on (r.truck_id)
         p_org, r.truck_id, r.external_vehicle_id, r.kind, r.taken_at, r.url, r.url_expires_at, pg_catalog.now()
    from (
      select (e.value ->> 'truck_id')::uuid as truck_id,
             e.value ->> 'external_vehicle_id' as external_vehicle_id,
             e.value ->> 'kind' as kind,
             (e.value ->> 'taken_at')::timestamptz as taken_at,
             e.value ->> 'url' as url,
             (e.value ->> 'url_expires_at')::timestamptz as url_expires_at,
             e.ordinality as n
        from pg_catalog.jsonb_array_elements(p_rows) with ordinality e
    ) r
   order by r.truck_id, r.taken_at desc, r.url_expires_at desc, r.n desc
  on conflict (truck_id) do update set
    external_vehicle_id = excluded.external_vehicle_id,
    kind = excluded.kind,
    taken_at = excluded.taken_at,
    url = excluded.url,
    url_expires_at = excluded.url_expires_at,
    received_at = excluded.received_at
  -- An older still never overwrites a newer one; at the same instant only a later
  -- expiry (a re-issued link) does; one of another provider vehicle (a re-link)
  -- always does; and never another room's row.
  where s.organization_id = excluded.organization_id
    and (s.taken_at < excluded.taken_at
         or (s.taken_at = excluded.taken_at and s.url_expires_at < excluded.url_expires_at)
         or s.external_vehicle_id is distinct from excluded.external_vehicle_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- For the settings screen (0009, 0017, 0036): the reset of a room's connection also
-- forgets the room's camera stills, which belonged to the old provider, base URL
-- or token. Exactly 0036's body, plus the truck_camera_stills delete.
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
  delete from public.truck_camera_stills s where s.organization_id = p_org;
$$;

revoke all on function public.telematics_camera_still_problem(jsonb) from public, anon, authenticated;
revoke all on function public.upsert_truck_camera_stills(uuid, jsonb) from public, anon, authenticated;
-- The check is a pure function (no data access); the service role may call it to test input.
grant execute on function public.telematics_camera_still_problem(jsonb) to service_role;
grant execute on function public.upsert_truck_camera_stills(uuid, jsonb) to service_role;
-- reset_telematics_sync keeps its 0009 rights (create or replace keeps them); stated again.
revoke all on function public.reset_telematics_sync(uuid) from public, anon, authenticated;
grant execute on function public.reset_telematics_sync(uuid) to service_role;

-- ── 3. Row level security, policy and privileges ───────────────────────────

alter table public.truck_camera_stills enable row level security;

-- As truck_positions: seen by dispatch and by loads.
create policy "truck_camera_stills select" on public.truck_camera_stills
  for select to authenticated
  using (organization_id in (select public.module_org_ids('dispatch'))
         or organization_id in (select public.module_org_ids('loads')));

revoke all on table public.truck_camera_stills from public, anon, authenticated;
-- Every column but url: the provider's link never reaches a client.
grant select (id, organization_id, truck_id, external_vehicle_id, kind, taken_at, url_expires_at,
              received_at, created_at, updated_at)
  on public.truck_camera_stills to authenticated;
grant all on table public.truck_camera_stills to service_role;

-- ── 4. Self-test ───────────────────────────────────────────────────────────
-- Everything it writes is undone by a sentinel exception caught at the end.

do $$
declare
  v_org uuid;
  v_other uuid;
  v_bare uuid;
  v_truck uuid;
  v_foreign uuid;
  v_reset_truck uuid;
  v_trailer uuid;
  v_reset_trailer uuid;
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
  v_row public.truck_camera_stills;
  v_role name := current_user;
  v_can_set boolean;
  v_now timestamptz := pg_catalog.now();
  -- ISO-8601 text of the instants, as JSON carries them.
  v_t0 text := pg_catalog.to_jsonb(pg_catalog.now() - interval '30 minutes') #>> '{}';
  v_t_old text := pg_catalog.to_jsonb(pg_catalog.now() - interval '40 minutes') #>> '{}';
  v_t_new text := pg_catalog.to_jsonb(pg_catalog.now() - interval '20 minutes') #>> '{}';
  v_e0 text := pg_catalog.to_jsonb(pg_catalog.now() + interval '2 hours') #>> '{}';
  v_e_late text := pg_catalog.to_jsonb(pg_catalog.now() + interval '3 hours') #>> '{}';
  v_e_early text := pg_catalog.to_jsonb(pg_catalog.now() - interval '35 minutes') #>> '{}';
begin
  -- Rights: only the service role writes; clients read every column but url.
  if has_function_privilege('anon', 'public.upsert_truck_camera_stills(uuid, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.upsert_truck_camera_stills(uuid, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.upsert_truck_camera_stills(uuid, jsonb)', 'execute') then
    raise exception '0037: wrong execute grants on upsert_truck_camera_stills';
  end if;
  if has_function_privilege('anon', 'public.telematics_camera_still_problem(jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.telematics_camera_still_problem(jsonb)', 'execute') then
    raise exception '0037: a client may execute telematics_camera_still_problem';
  end if;
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'upsert_truck_camera_stills') <> 1
     or not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'upsert_truck_camera_stills'
                     and p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[]))) then
    raise exception '0037: upsert_truck_camera_stills is not one security definer function with search_path = ''''';
  end if;
  if has_table_privilege('anon', 'public.truck_camera_stills', 'select')
     or has_any_column_privilege('anon', 'public.truck_camera_stills', 'select')
     or has_table_privilege('authenticated', 'public.truck_camera_stills', 'select')
     or not has_column_privilege('authenticated', 'public.truck_camera_stills', 'taken_at', 'select')
     or has_column_privilege('authenticated', 'public.truck_camera_stills', 'url', 'select')
     or has_any_column_privilege('authenticated', 'public.truck_camera_stills', 'insert')
     or has_any_column_privilege('authenticated', 'public.truck_camera_stills', 'update')
     or has_table_privilege('authenticated', 'public.truck_camera_stills', 'delete') then
    raise exception '0037: wrong table privileges on truck_camera_stills';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.truck_camera_stills'::regclass) then
    raise exception '0037: row level security is off on truck_camera_stills';
  end if;

  begin
    insert into public.organizations (name) values ('0037 self-test') returning id into v_org;
    insert into public.organizations (name) values ('0037 self-test other') returning id into v_other;
    -- A room whose connection is absent, to see that it writes nothing.
    insert into public.organizations (name) values ('0037 self-test bare') returning id into v_bare;
    insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-C1') returning id into v_truck;
    insert into public.trucks (organization_id, unit_number) values (v_other, 'ST-C2') returning id into v_foreign;
    insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);

    -- A write counts 1.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', v_t0,
      'url', 'https://example.invalid/still-1.jpg', 'url_expires_at', v_e0)));
    select * into v_row from public.truck_camera_stills where truck_id = v_truck;
    if v_n is distinct from 1 or v_row.organization_id is distinct from v_org or v_row.kind is distinct from 'trip_end'
       or v_row.url is distinct from 'https://example.invalid/still-1.jpg' or v_row.external_vehicle_id is distinct from 'v-1'
       or v_row.taken_at is distinct from v_now - interval '30 minutes' then
      raise exception '0037 behaviour: the first still was not stored (% rows)', v_n;
    end if;

    -- An older still counts 0 and leaves the row.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_start', 'taken_at', v_t_old,
      'url', 'https://example.invalid/old.jpg', 'url_expires_at', v_e_late)));
    select * into v_row from public.truck_camera_stills where truck_id = v_truck;
    if v_n is distinct from 0 or v_row.kind is distinct from 'trip_end' or v_row.url is distinct from 'https://example.invalid/still-1.jpg' then
      raise exception '0037 behaviour: an older still was written (% rows)', v_n;
    end if;

    -- The same taken_at with the same, or an earlier, expiry counts 0.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', v_t0,
      'url', 'https://example.invalid/same.jpg', 'url_expires_at', v_e0)));
    if v_n is distinct from 0 or (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'https://example.invalid/still-1.jpg' then
      raise exception '0037 behaviour: an equal still with an equal expiry was written (% rows)', v_n;
    end if;

    -- The same taken_at with a later expiry counts 1 (the link was refreshed).
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', v_t0,
      'url', 'https://example.invalid/refreshed.jpg', 'url_expires_at', v_e_late)));
    select * into v_row from public.truck_camera_stills where truck_id = v_truck;
    if v_n is distinct from 1 or v_row.url is distinct from 'https://example.invalid/refreshed.jpg'
       or v_row.url_expires_at is distinct from v_now + interval '3 hours' then
      raise exception '0037 behaviour: a refreshed link was not stored (% rows)', v_n;
    end if;

    -- Of two rows of one truck in one call the latest taken_at counts, one row written.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_start', 'taken_at', v_t_new,
        'url', 'https://example.invalid/new.jpg', 'url_expires_at', v_e_late),
      pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', v_t_old,
        'url', 'https://example.invalid/older.jpg', 'url_expires_at', v_e_late)));
    select * into v_row from public.truck_camera_stills where truck_id = v_truck;
    if v_n is distinct from 1 or v_row.url is distinct from 'https://example.invalid/new.jpg' or v_row.kind is distinct from 'trip_start' then
      raise exception '0037 behaviour: of two rows the latest did not count (% rows)', v_n;
    end if;

    -- A still of another provider vehicle and an OLDER instant counts 1 and replaces the row (a re-link).
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-2', 'kind', 'trip_end', 'taken_at', v_t_old,
      'url', 'https://example.invalid/relink.jpg', 'url_expires_at', v_e0)));
    select * into v_row from public.truck_camera_stills where truck_id = v_truck;
    if v_n is distinct from 1 or v_row.external_vehicle_id is distinct from 'v-2' or v_row.url is distinct from 'https://example.invalid/relink.jpg'
       or v_row.taken_at is distinct from v_now - interval '40 minutes' then
      raise exception '0037 behaviour: a still of another provider vehicle did not replace the row (% rows)', v_n;
    end if;
    -- The same vehicle's older still is then skipped again.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-2', 'kind', 'trip_end', 'taken_at', pg_catalog.to_jsonb(pg_catalog.now() - interval '50 minutes') #>> '{}',
      'url', 'https://example.invalid/relink-older.jpg', 'url_expires_at', v_e_late)));
    if v_n is distinct from 0 or (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'https://example.invalid/relink.jpg' then
      raise exception '0037 behaviour: an older still of the same provider vehicle was written (% rows)', v_n;
    end if;
    -- Back to the first vehicle's newer still for the checks that follow.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_start', 'taken_at', v_t_new,
      'url', 'https://example.invalid/new.jpg', 'url_expires_at', v_e_late)));
    if v_n is distinct from 1 then
      raise exception '0037 behaviour: the first vehicle did not return (% rows)', v_n;
    end if;

    -- The simulator's marker is a valid link (a later expiry at the same instant stores it), then the https link returns.
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_start', 'taken_at', v_t_new,
      'url', 'sim:camera-still', 'url_expires_at', pg_catalog.to_jsonb(pg_catalog.now() + interval '4 hours') #>> '{}')));
    if v_n is distinct from 1 or (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'sim:camera-still' then
      raise exception '0037 behaviour: the simulator marker was refused or not stored (% rows)', v_n;
    end if;
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_start', 'taken_at', v_t_new,
      'url', 'https://example.invalid/new.jpg', 'url_expires_at', pg_catalog.to_jsonb(pg_catalog.now() + interval '5 hours') #>> '{}')));
    if v_n is distinct from 1 then
      raise exception '0037 behaviour: the https link did not replace the marker (% rows)', v_n;
    end if;

    -- A truck of another room: the call is refused (23503) and the room's own row of the call is not written.
    begin
      v_failed := false;
      perform public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', v_t0,
          'url', 'https://example.invalid/x.jpg', 'url_expires_at', v_e_late),
        pg_catalog.jsonb_build_object('truck_id', v_foreign, 'external_vehicle_id', 'v-9', 'kind', 'trip_end', 'taken_at', v_t0,
          'url', 'https://example.invalid/y.jpg', 'url_expires_at', v_e_late)));
    exception when foreign_key_violation then
      v_failed := true;
    end;
    if not v_failed
       or (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'https://example.invalid/new.jpg'
       or exists (select 1 from public.truck_camera_stills s where s.truck_id = v_foreign) then
      raise exception '0037 behaviour: a row of another room was not refused whole';
    end if;

    -- Malformed rows are refused (22023, 'invalid_rows: row <n>: <field>') and nothing is written.
    declare
      v_case record;
    begin
      for v_case in select * from (values
          ('kind driver', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'driver',
              'taken_at', v_t_new, 'url', 'https://example.invalid/z.jpg', 'url_expires_at', v_e_late)), 'invalid_rows: row 1: kind'),
          ('an http link', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'http://example.invalid/z.jpg', 'url_expires_at', v_e_late)), 'invalid_rows: row 1: url'),
          ('expiry before taken_at', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'https://example.invalid/z.jpg', 'url_expires_at', v_e_early)), 'invalid_rows: row 1: url_expires_at'),
          ('expiry 32 days ahead', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'https://example.invalid/z.jpg',
              'url_expires_at', pg_catalog.to_jsonb(pg_catalog.now() + interval '32 days') #>> '{}')), 'invalid_rows: row 1: url_expires_at'),
          ('a near-miss marker', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'sim:camera-still2', 'url_expires_at', v_e_late)), 'invalid_rows: row 1: url'),
          ('no url', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url_expires_at', v_e_late)), 'invalid_rows: row 1: url'),
          ('no external_vehicle_id', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'https://example.invalid/z.jpg', 'url_expires_at', v_e_late)), 'invalid_rows: row 1: external_vehicle_id'),
          ('an extra key', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'https://example.invalid/z.jpg', 'url_expires_at', v_e_late, 'organization_id', v_other)), 'invalid_rows: row 1: unknown key'),
          ('a bad second row', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end',
              'taken_at', v_t_new, 'url', 'https://example.invalid/z.jpg', 'url_expires_at', v_e_late), 7), 'invalid_rows: row 2: not an object'),
          ('not an array', pg_catalog.jsonb_build_object('truck_id', v_truck), 'invalid_rows: an array is required')
        ) c (label, rows, says) loop
        v_failed := false;
        v_message := null;
        begin
          perform public.upsert_truck_camera_stills(v_org, v_case.rows);
        exception when sqlstate '22023' then
          v_failed := true;
          v_message := sqlerrm;
        end;
        if not v_failed or v_message is distinct from v_case.says then
          raise exception '0037 behaviour: % gave %', v_case.label, coalesce(v_message, 'no refusal');
        end if;
      end loop;
    end;
    begin
      v_failed := false;
      perform public.upsert_truck_camera_stills(null, '[]'::jsonb);
    exception when sqlstate '22023' then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0037 behaviour: a call without a room was accepted';
    end if;
    if (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'https://example.invalid/new.jpg' then
      raise exception '0037 behaviour: a refused call wrote';
    end if;

    -- A room without an enabled connection writes 0: absent, off, archived.
    insert into public.trucks (organization_id, unit_number) values (v_bare, 'ST-C3') returning id into v_uid;
    v_n := public.upsert_truck_camera_stills(v_bare, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_uid, 'external_vehicle_id', 'v-3', 'kind', 'trip_end', 'taken_at', v_t0,
      'url', 'https://example.invalid/b.jpg', 'url_expires_at', v_e0)));
    if v_n is distinct from 0 or exists (select 1 from public.truck_camera_stills s where s.truck_id = v_uid) then
      raise exception '0037 behaviour: wrote for a room without a connection';
    end if;
    update public.telematics_connections set is_enabled = false where organization_id = v_org;
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', pg_catalog.to_jsonb(pg_catalog.now() - interval '1 minute') #>> '{}',
      'url', 'https://example.invalid/d.jpg', 'url_expires_at', v_e_late)));
    if v_n is distinct from 0 or (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'https://example.invalid/new.jpg' then
      raise exception '0037 behaviour: wrote for a disabled connection';
    end if;
    update public.telematics_connections set is_enabled = true where organization_id = v_org;
    update public.organizations set archived_at = v_now where id = v_org;
    v_n := public.upsert_truck_camera_stills(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'truck_id', v_truck, 'external_vehicle_id', 'v-1', 'kind', 'trip_end', 'taken_at', pg_catalog.to_jsonb(pg_catalog.now() - interval '1 minute') #>> '{}',
      'url', 'https://example.invalid/d.jpg', 'url_expires_at', v_e_late)));
    if v_n is distinct from 0 or (select s.url from public.truck_camera_stills s where s.truck_id = v_truck) is distinct from 'https://example.invalid/new.jpg' then
      raise exception '0037 behaviour: wrote for an archived room';
    end if;
    update public.organizations set archived_at = null where id = v_org;

    -- The table's own checks, as the migration role, past the writer: a link that is not https or the marker,
    -- and an expiry not after taken_at, are refused (23514).
    foreach v_message in array array['url_scheme', 'expiry'] loop
      begin
        v_failed := false;
        insert into public.truck_camera_stills (organization_id, truck_id, external_vehicle_id, kind, taken_at, url, url_expires_at)
          values (v_other, v_foreign, 'chk', 'trip_end', v_now,
                  case v_message when 'url_scheme' then 'ftp://example.invalid/a.jpg' else 'https://example.invalid/a.jpg' end,
                  case v_message when 'url_scheme' then v_now + interval '1 hour' else v_now end);
      exception when check_violation then
        v_failed := true;
      end;
      if not v_failed then
        raise exception '0037 behaviour: the table accepted a row breaking its % check', v_message;
      end if;
    end loop;

    -- Reads as a member: a dispatch member and a loads member read the room's row, a member with neither
    -- reads none, no one can write, and no one can read the url column. Needs accounts and sessions, which
    -- only a role that passes their row security may create (as in 0035, 0036; qa:rls covers it otherwise).
    if has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.sessions', 'insert')
       and coalesce((select r.rolbypassrls or r.rolsuper from pg_catalog.pg_roles r where r.rolname = current_user), false) then
      insert into auth.users (id, email, raw_user_meta_data) values
        (v_dispatch, '0037-dispatch-' || v_dispatch::text || '@example.invalid', '{"full_name": "Self-test Dispatch"}'::jsonb),
        (v_loads, '0037-loads-' || v_loads::text || '@example.invalid', '{"full_name": "Self-test Loads"}'::jsonb),
        (v_none, '0037-none-' || v_none::text || '@example.invalid', '{"full_name": "Self-test None"}'::jsonb);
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
        raise warning '0037: % cannot set role authenticated; the member reads of truck_camera_stills are skipped (qa:rls covers them)', session_user;
      else
        for v_uid, v_count in select * from (values (v_dispatch, 1::bigint), (v_loads, 1::bigint), (v_none, 0::bigint)) c (uid, want) loop
          perform pg_catalog.set_config('request.jwt.claims',
            pg_catalog.json_build_object('sub', v_uid, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_uid)::text, true);
          if public.verified_uid() is distinct from v_uid then
            raise exception '0037 behaviour: could not sign in as %', v_uid;
          end if;
          set local role authenticated;
          -- The columns a client may read.
          select pg_catalog.count(*) into v_n from public.truck_camera_stills;
          begin
            execute 'select id, organization_id, truck_id, external_vehicle_id, kind, taken_at, url_expires_at, received_at, created_at, updated_at from public.truck_camera_stills';
            v_message := 'ok';
          exception when others then
            v_message := sqlstate;
          end;
          begin
            v_failed := false;
            insert into public.truck_camera_stills (organization_id, truck_id, external_vehicle_id, kind, taken_at, url, url_expires_at)
              values (v_org, v_foreign, 'x', 'trip_end', v_now, 'https://example.invalid/w.jpg', v_now + interval '1 hour');
          exception when insufficient_privilege then
            v_failed := true;
          end;
          execute pg_catalog.format('set local role %I', v_role);
          if v_n::bigint is distinct from v_count then
            raise exception '0037 behaviour: member % read % rows instead of %', v_uid, v_n, v_count;
          end if;
          if v_message is distinct from 'ok' then
            raise exception '0037 behaviour: member % could not read the non-url columns (%)', v_uid, v_message;
          end if;
          if not v_failed then
            raise exception '0037 behaviour: a client could insert into truck_camera_stills';
          end if;
          -- url, and * (which includes it), are refused with 42501 even where the member may see the row.
          set local role authenticated;
          foreach v_message in array array['select url from public.truck_camera_stills',
                                           'select * from public.truck_camera_stills',
                                           'select count(url) from public.truck_camera_stills',
                                           'select id from public.truck_camera_stills where url is not null'] loop
            begin
              v_failed := false;
              execute v_message;
            exception when insufficient_privilege then
              v_failed := true;
            end;
            if not v_failed then
              execute pg_catalog.format('set local role %I', v_role);
              raise exception '0037 behaviour: member % could read url through: %', v_uid, v_message;
            end if;
          end loop;
          execute pg_catalog.format('set local role %I', v_role);
        end loop;
        if current_user is distinct from v_role then
          raise exception '0037 behaviour: the member reads left the role % instead of %', current_user, v_role;
        end if;
      end if;
      perform pg_catalog.set_config('request.jwt.claims', '', true);
    else
      raise warning '0037: % cannot write auth.users and auth.sessions past their RLS; the member reads are skipped (qa:rls covers them)', current_user;
    end if;

    -- The reset of a room's connection drops its stills and trailer points (and, as before, its truck
    -- positions and hours) and nothing of another room.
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
    insert into public.trailers (organization_id, unit_number) values (v_org, 'ST-RT1') returning id into v_trailer;
    insert into public.trailers (organization_id, unit_number) values (v_other, 'ST-RT2') returning id into v_reset_trailer;
    insert into public.trailer_positions (organization_id, trailer_id, lat, lng, located_at, external_trailer_id)
      values (v_org, v_trailer, 41.5, -88.1, v_now, 'r-t1'), (v_other, v_reset_trailer, 41.5, -88.1, v_now, 'r-t2');
    insert into public.truck_camera_stills (organization_id, truck_id, external_vehicle_id, kind, taken_at, url, url_expires_at)
      values (v_other, v_reset_truck, 'r-2', 'trip_end', v_now, 'https://example.invalid/r.jpg', v_now + interval '1 hour');
    if (select pg_catalog.count(*) from public.truck_camera_stills s where s.organization_id = v_org) <> 1
       or (select pg_catalog.count(*) from public.trailer_positions p where p.organization_id = v_org) <> 1 then
      raise exception '0037 behaviour: the reset test needs a still and a trailer point in its room';
    end if;
    perform public.reset_telematics_sync(v_org);
    if exists (select 1 from public.truck_camera_stills s where s.organization_id = v_org)
       or exists (select 1 from public.trailer_positions p where p.organization_id = v_org)
       or exists (select 1 from public.truck_positions p where p.organization_id = v_org)
       or exists (select 1 from public.driver_hos h where h.organization_id = v_org) then
      raise exception '0037 behaviour: reset_telematics_sync kept the room''s stills, trailer points, positions or hours';
    end if;
    if (select pg_catalog.count(*) from public.truck_camera_stills s where s.organization_id = v_other) <> 1
       or (select pg_catalog.count(*) from public.trailer_positions p where p.organization_id = v_other) <> 1
       or (select pg_catalog.count(*) from public.truck_positions p where p.organization_id = v_other) <> 1
       or (select pg_catalog.count(*) from public.driver_hos h where h.organization_id = v_other) <> 1 then
      raise exception '0037 behaviour: reset_telematics_sync touched another room';
    end if;
    if has_function_privilege('anon', 'public.reset_telematics_sync(uuid)', 'execute')
       or has_function_privilege('authenticated', 'public.reset_telematics_sync(uuid)', 'execute')
       or not has_function_privilege('service_role', 'public.reset_telematics_sync(uuid)', 'execute') then
      raise exception '0037: wrong execute grants on reset_telematics_sync';
    end if;

    raise exception '0037 self-test: undo';
  exception when raise_exception then
    if sqlerrm is distinct from '0037 self-test: undo' then
      raise;
    end if;
  end;

  -- Nothing is left behind.
  if current_user is distinct from v_role then
    raise exception '0037: the self-test left the role % instead of %', current_user, v_role;
  end if;
  if exists (select 1 from public.organizations o where o.id in (v_org, v_other, v_bare))
     or exists (select 1 from auth.users u where u.id in (v_dispatch, v_loads, v_none))
     or exists (select 1 from auth.sessions s where s.user_id in (v_dispatch, v_loads, v_none))
     or coalesce(pg_catalog.current_setting('request.jwt.claims', true), '') <> '' then
    raise exception '0037: the self-test left something behind';
  end if;
end $$;

commit;
