-- 0009. Telematics (spec 5.8, 10а.3, 10а.5, 10а.6): the room's connection to a
-- GPS/ELD provider, the provider token in Supabase Vault, the latest position
-- of each truck, the latest hours-of-service snapshot of each driver, and the
-- live view the map reads.
--
-- Rights:
--   * telematics_connections: read with admin:view (the settings page guards at
--     view level), inserted and updated by room admins (owner or admin:edit),
--     and then only provider, config and is_enabled. The sync columns
--     (feed_cursor, sync_started_at, sync_claim, retry_after) are granted to
--     no client, not even for select; last_sync_at, last_attempt_at,
--     last_error, last_error_code and capabilities are readable, written only
--     by the service role (the sync, and reset_telematics_sync for settings).
--   * truck_positions, driver_hos: read with dispatch:view or loads:view
--     (10а.6); written only by upsert_truck_positions() / upsert_driver_hos(),
--     which only the service role may call. No client insert, update, delete.
--   * Delete is granted to no client on any table here.
--
-- The token. set_room_secret() and get_room_secret() are the only route to it
-- and only the service role may execute them. They keep one Vault secret per
-- room and name, named 'room:<organization uuid>:<name>', the name checked
-- against ^[a-z_]{1,40}$ before anything else. No error message carries a
-- secret or its value (the messages are fixed words). The vault schema is not
-- exposed by the API (supabase/config.toml: api.schemas = public,
-- graphql_public) and anon/authenticated have no privilege on it. The service
-- role itself can read vault.decrypted_secrets directly through SQL (Supabase
-- grants it); that is accepted: the service key is the server's own key. A
-- deleted room takes its secrets with it (organizations_drop_room_secrets).
-- Vault's encryption key lives outside the database: on the local stack it is
-- generated when the database container first starts, so recreating that
-- container (a db reset does not) leaves stored local tokens unreadable and
-- they must be pasted again; in the cloud the platform manages the key.
--
-- Positions and hours are a cache (replaced in place, no archived_at). An
-- older fix never overwrites a newer one; nothing is written for a room whose
-- connection is absent or disabled, or whose room is archived; a row naming another room's truck or
-- driver aborts the whole call (23503); malformed input aborts the whole call
-- (22023 'invalid_rows: row <n>: <field>') before anything is written. Neither
-- function touches loads: telematics never changes a load (10а.3).
--
-- live_truck_list runs with its owner's rights ON PURPOSE (a dispatch viewer
-- sees driver names and the active load without the drivers or loads module,
-- the same ruling as the loads views). It is therefore its own gate: its where
-- clause admits only trucks of rooms where the caller has dispatch:view, and
-- every join is on (organization_id, id), so a joined row is always of the
-- truck's own room. security_barrier keeps a caller's filters from running
-- before that gate. It returns nothing to the service role (no user).

begin;

-- ── 0. Vault preconditions ─────────────────────────────────────────────────
-- The token path needs the supabase_vault extension (0.3.1 on the local stack)
-- and these rights of the migration owner, who owns the definer functions
-- below. Without them the plan's fallback (an encrypted column) applies:
-- abort instead of creating a store that cannot work.
do $$ begin
  if not exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    raise exception '0009: extension supabase_vault is not available; use the encrypted-column fallback';
  end if;
end $$;

create extension if not exists supabase_vault with schema vault;

do $$ begin
  if not (has_table_privilege(current_user, 'vault.secrets', 'select,delete')
          and has_table_privilege(current_user, 'vault.decrypted_secrets', 'select')
          and has_function_privilege(current_user, 'vault.create_secret(text, text, text, uuid)', 'execute')
          and has_function_privilege(current_user, 'vault.update_secret(uuid, text, text, text, uuid)', 'execute')) then
    raise exception '0009: % lacks a Vault privilege the secret functions need', current_user;
  end if;
end $$;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

create table public.telematics_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('samsara', 'simulator')),
  -- Non-secret settings: only the key baseUrl, empty (the default host) or one
  -- of the three Samsara API hosts (the same list as SAMSARA_HOSTS in
  -- src/lib/telematics/hosts.ts, which checks it again before any request).
  config jsonb not null default '{}'::jsonb,
  is_enabled boolean not null default false,
  last_sync_at timestamptz,
  -- Text built by our own code from last_error_code, never a provider response.
  last_error text check (last_error is null or (length(last_error) between 1 and 300 and last_error !~ '[[:cntrl:]]')),
  last_error_code text check (last_error_code in (
    'auth', 'licence', 'rate_limited', 'unavailable', 'bad_response', 'no_token', 'internal'
  )),
  -- { "vehicles": n, "gps": state, "hos": state } from the last test or sync.
  capabilities jsonb,
  -- Sync state: no client privilege at all.
  feed_cursor text check (length(feed_cursor) between 1 and 2048),
  sync_started_at timestamptz,
  -- The running sync's claim (claim_telematics_sync); finish names it, so a run
  -- whose 2-minute lease expired can no longer change the row.
  sync_claim uuid,
  -- End of the last sync that held the claim, ok or not: the cooldowns count from it.
  last_attempt_at timestamptz,
  retry_after timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint telematics_connections_organization_id_key unique (organization_id),
  constraint telematics_connections_config_shape check (
    case when jsonb_typeof(config) = 'object' then
      (config - 'baseUrl') = '{}'::jsonb
      and (not (config ? 'baseUrl') or (
        jsonb_typeof(config -> 'baseUrl') = 'string'
        and (config ->> 'baseUrl' = ''
             or (config ->> 'baseUrl' ~ '^https://[A-Za-z0-9.-]+/?$'
                 and lower(config ->> 'baseUrl') ~ '^https://(api\.samsara\.com|api\.eu\.samsara\.com|api\.ca\.samsara\.com)/?$'))
      ))
    else false end
  ),
  constraint telematics_connections_error_has_code check (last_error is null or last_error_code is not null),
  constraint telematics_connections_capabilities_shape check (
    capabilities is null or (
      case when jsonb_typeof(capabilities) = 'object' then
        (capabilities - array['vehicles', 'gps', 'hos']) = '{}'::jsonb
        and capabilities ?& array['vehicles', 'gps', 'hos']
        and coalesce(jsonb_path_match(capabilities,
          'strict $.vehicles.type() == "number" && $.vehicles >= 0 && $.vehicles == $.vehicles.floor()
           && ($.gps == "available" || $.gps == "not_licensed" || $.gps == "not_supported")
           && ($.hos == "available" || $.hos == "not_licensed" || $.hos == "not_supported")', '{}', true), false)
      else false end
    )
  )
);

create table public.truck_positions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  truck_id uuid not null,
  lat numeric(9,6) not null check (lat between -90 and 90),
  lng numeric(9,6) not null check (lng between -180 and 180),
  heading_deg smallint check (heading_deg between 0 and 359),
  speed_mph numeric(5,1) check (speed_mph between 0 and 150),
  odometer_mi numeric(10,1) check (odometer_mi >= 0),
  -- Time of the fix; received_at is when the sync stored it.
  located_at timestamptz not null,
  received_at timestamptz not null default now(),
  location_label text check (length(location_label) <= 200),
  external_vehicle_id text not null check (length(external_vehicle_id) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint truck_positions_truck_id_key unique (truck_id),
  -- A cached point goes with its truck (trucks are archived, not deleted, by the app).
  constraint truck_positions_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id) on delete cascade
);

create index truck_positions_organization_id_idx on public.truck_positions (organization_id);

create table public.driver_hos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id uuid not null,
  duty_status text not null check (duty_status in (
    'off_duty', 'sleeper_berth', 'driving', 'on_duty', 'yard_move', 'personal_conveyance', 'unknown'
  )),
  -- Whole minutes; at most two weeks (a 70-hour cycle is 4200).
  drive_remaining_min int check (drive_remaining_min between 0 and 20160),
  shift_remaining_min int check (shift_remaining_min between 0 and 20160),
  cycle_remaining_min int check (cycle_remaining_min between 0 and 20160),
  captured_at timestamptz not null,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_hos_driver_id_key unique (driver_id),
  constraint driver_hos_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id) on delete cascade
);

create index driver_hos_organization_id_idx on public.driver_hos (organization_id);

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger telematics_connections_set_updated_at
  before update on public.telematics_connections
  for each row execute function public.set_updated_at();
create trigger telematics_connections_prevent_org_change
  before update on public.telematics_connections
  for each row execute function public.prevent_org_change();

create trigger truck_positions_set_updated_at
  before update on public.truck_positions
  for each row execute function public.set_updated_at();
create trigger truck_positions_prevent_org_change
  before update on public.truck_positions
  for each row execute function public.prevent_org_change();

create trigger driver_hos_set_updated_at
  before update on public.driver_hos
  for each row execute function public.set_updated_at();
create trigger driver_hos_prevent_org_change
  before update on public.driver_hos
  for each row execute function public.prevent_org_change();

-- ── 3. Secrets in Vault ────────────────────────────────────────────────────
-- Owner rights (they reach vault, which no client may). Service role only.
-- Errors are fixed words: never the secret, never a value of the caller.

-- Stores p_secret as room p_org's secret p_name; null or blank deletes it.
create or replace function public.set_room_secret(p_org uuid, p_name text, p_secret text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_id uuid;
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_secret_name';
  end if;
  if p_org is null or not exists (select 1 from public.organizations o where o.id = p_org) then
    raise exception 'invalid_secret_room';
  end if;
  -- Built only from the uuid and the checked name.
  v_name := 'room:' || p_org::text || ':' || p_name;
  -- Two concurrent first saves of one name must not both create.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_name, 0));
  if p_secret is null or p_secret ~ '^\s*$' then
    delete from vault.secrets s where s.name = v_name;
    return;
  end if;
  -- A token is one printable line: a control character could split an HTTP header.
  if pg_catalog.length(p_secret) > 4096 or p_secret ~ '[[:cntrl:]]' then
    raise exception 'invalid_secret_value';
  end if;
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(p_secret, v_name, 'TMS room secret');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end;
$$;

-- Room p_org's secret p_name, or null when there is none.
create or replace function public.get_room_secret(p_org uuid, p_name text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_secret text;
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_secret_name';
  end if;
  if p_org is null then
    return null;
  end if;
  select d.decrypted_secret into v_secret
    from vault.decrypted_secrets d
   where d.name = 'room:' || p_org::text || ':' || p_name;
  return nullif(v_secret, '');
end;
$$;

-- After a room is deleted (service role or migrations only), its secrets go too.
create or replace function public.drop_room_secrets()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets s where s.name like 'room:' || old.id::text || ':%';
  return old;
end;
$$;

-- Whether room p_org has secret p_name: a yes/no question that never decrypts it.
create or replace function public.has_room_secret(p_org uuid, p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_name is null or p_name !~ '^[a-z_]{1,40}$' then
    raise exception 'invalid_secret_name';
  end if;
  if p_org is null then
    return false;
  end if;
  return exists (select 1 from vault.secrets s where s.name = 'room:' || p_org::text || ':' || p_name);
end;
$$;

revoke all on function public.set_room_secret(uuid, text, text) from public, anon, authenticated;
revoke all on function public.get_room_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.has_room_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.drop_room_secrets() from public, anon, authenticated;
grant execute on function public.set_room_secret(uuid, text, text) to service_role;
grant execute on function public.get_room_secret(uuid, text) to service_role;
grant execute on function public.has_room_secret(uuid, text) to service_role;

create trigger organizations_drop_room_secrets
  after delete on public.organizations
  for each row execute function public.drop_room_secrets();

-- ── 4. Writing positions and hours ─────────────────────────────────────────

-- True when p_value is a JSON number in [p_min, p_max] (whole when p_whole).
-- Never raises: anything else, a missing key included, is false.
create or replace function public.telematics_json_number(p_value jsonb, p_min numeric, p_max numeric, p_whole boolean)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v numeric;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'number' then
    return false;
  end if;
  v := p_value::numeric;
  return v >= p_min and v <= p_max and (not p_whole or v = pg_catalog.trunc(v));
end;
$$;

-- True when p_value is a JSON string holding an ISO-8601 instant with a zone,
-- from 2000 on and at most 5 minutes ahead of the database clock (a fix from
-- the future would freeze the row: older fixes never overwrite newer ones).
create or replace function public.telematics_json_instant(p_value jsonb)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v text;
  t timestamptz;
begin
  if p_value is null or pg_catalog.jsonb_typeof(p_value) <> 'string' then
    return false;
  end if;
  v := p_value #>> '{}';
  if v !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$'
     or not pg_catalog.pg_input_is_valid(v, 'timestamptz') then
    return false;
  end if;
  t := v::timestamptz;
  return t >= '2000-01-01T00:00:00Z'::timestamptz and t <= pg_catalog.now() + interval '5 minutes';
end;
$$;

-- The first problem of one input row of upsert_truck_positions (a field name), or null.
create or replace function public.telematics_position_problem(p_row jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return 'not an object';
  end if;
  if (p_row - array['truck_id', 'lat', 'lng', 'heading_deg', 'speed_mph', 'odometer_mi', 'located_at',
                    'location_label', 'external_vehicle_id']) <> '{}'::jsonb then
    return 'unknown key';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'truck_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(p_row ->> 'truck_id', 'uuid') then
    return 'truck_id';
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
  if coalesce(pg_catalog.jsonb_typeof(p_row -> 'odometer_mi'), 'null') <> 'null'
     and not public.telematics_json_number(p_row -> 'odometer_mi', 0, 999999999, false) then
    return 'odometer_mi';
  end if;
  if not public.telematics_json_instant(p_row -> 'located_at') then
    return 'located_at';
  end if;
  if coalesce(pg_catalog.jsonb_typeof(p_row -> 'location_label'), 'null') <> 'null'
     and (pg_catalog.jsonb_typeof(p_row -> 'location_label') <> 'string'
          or pg_catalog.length(p_row ->> 'location_label') > 200) then
    return 'location_label';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'external_vehicle_id') is distinct from 'string'
     or pg_catalog.length(p_row ->> 'external_vehicle_id') not between 1 and 64 then
    return 'external_vehicle_id';
  end if;
  return null;
end;
$$;

-- The first problem of one input row of upsert_driver_hos (a field name), or null.
create or replace function public.telematics_hos_problem(p_row jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  k text;
begin
  if p_row is null or pg_catalog.jsonb_typeof(p_row) <> 'object' then
    return 'not an object';
  end if;
  if (p_row - array['driver_id', 'duty_status', 'drive_remaining_min', 'shift_remaining_min',
                    'cycle_remaining_min', 'captured_at']) <> '{}'::jsonb then
    return 'unknown key';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'driver_id') is distinct from 'string'
     or not pg_catalog.pg_input_is_valid(p_row ->> 'driver_id', 'uuid') then
    return 'driver_id';
  end if;
  if pg_catalog.jsonb_typeof(p_row -> 'duty_status') is distinct from 'string'
     or (p_row ->> 'duty_status') not in ('off_duty', 'sleeper_berth', 'driving', 'on_duty', 'yard_move',
                                          'personal_conveyance', 'unknown') then
    return 'duty_status';
  end if;
  foreach k in array array['drive_remaining_min', 'shift_remaining_min', 'cycle_remaining_min'] loop
    if coalesce(pg_catalog.jsonb_typeof(p_row -> k), 'null') <> 'null'
       and not public.telematics_json_number(p_row -> k, 0, 20160, true) then
      return k;
    end if;
  end loop;
  if not public.telematics_json_instant(p_row -> 'captured_at') then
    return 'captured_at';
  end if;
  return null;
end;
$$;

-- Stores the latest fix of each truck of room p_org from p_rows, a JSON array
-- of { truck_id, lat, lng, located_at, external_vehicle_id, heading_deg?,
-- speed_mph?, odometer_mi?, location_label? } (absent optional keys store
-- null). Returns the number of rows written: 0 when the room has no enabled
-- connection; a row older than the stored fix is skipped; of several rows of
-- one truck the latest counts. Any malformed row (22023) or a truck outside
-- the room (23503) aborts the whole call: nothing is written.
create or replace function public.upsert_truck_positions(p_org uuid, p_rows jsonb)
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
    v_problem := public.telematics_position_problem(v_row);
    if v_problem is not null then
      raise exception 'invalid_rows: row %: %', v_i, v_problem using errcode = '22023';
    end if;
  end loop;

  -- Review Focus 4: nothing for a room whose connection is absent or off, or whose room
  -- is archived. FOR SHARE: a concurrent disable or archive waits for this call, and no
  -- call starts writing after it commits.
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
    raise exception 'truck_positions_truck_fk: a row names a truck outside the room'
      using errcode = '23503', constraint = 'truck_positions_truck_fk';
  end if;

  insert into public.truck_positions as tp (organization_id, truck_id, lat, lng, heading_deg, speed_mph, odometer_mi,
                                            located_at, received_at, location_label, external_vehicle_id)
  select distinct on (r.truck_id)
         p_org, r.truck_id, r.lat, r.lng, r.heading_deg, r.speed_mph, r.odometer_mi,
         r.located_at, pg_catalog.now(), r.location_label, r.external_vehicle_id
    from (
      select (e.value ->> 'truck_id')::uuid as truck_id,
             (e.value ->> 'lat')::numeric as lat,
             (e.value ->> 'lng')::numeric as lng,
             -- Through numeric: the validator accepts a whole-valued decimal such as 359.0.
             (e.value ->> 'heading_deg')::numeric::smallint as heading_deg,
             (e.value ->> 'speed_mph')::numeric as speed_mph,
             (e.value ->> 'odometer_mi')::numeric as odometer_mi,
             (e.value ->> 'located_at')::timestamptz as located_at,
             e.value ->> 'location_label' as location_label,
             e.value ->> 'external_vehicle_id' as external_vehicle_id,
             e.ordinality as n
        from pg_catalog.jsonb_array_elements(p_rows) with ordinality e
    ) r
   order by r.truck_id, r.located_at desc, r.n desc
  on conflict (truck_id) do update set
    lat = excluded.lat,
    lng = excluded.lng,
    heading_deg = excluded.heading_deg,
    speed_mph = excluded.speed_mph,
    odometer_mi = excluded.odometer_mi,
    located_at = excluded.located_at,
    received_at = excluded.received_at,
    location_label = excluded.location_label,
    external_vehicle_id = excluded.external_vehicle_id
  -- Review Focus 3: an older fix never overwrites a newer one; and never another room's row.
  where tp.organization_id = excluded.organization_id
    and tp.located_at <= excluded.located_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Stores the latest hours snapshot of each driver of room p_org from p_rows, a
-- JSON array of { driver_id, duty_status, captured_at, drive_remaining_min?,
-- shift_remaining_min?, cycle_remaining_min? } (whole minutes; absent clocks
-- store null). Same rules as upsert_truck_positions, with captured_at.
create or replace function public.upsert_driver_hos(p_org uuid, p_rows jsonb)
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
    v_problem := public.telematics_hos_problem(v_row);
    if v_problem is not null then
      raise exception 'invalid_rows: row %: %', v_i, v_problem using errcode = '22023';
    end if;
  end loop;

  -- Same gate as upsert_truck_positions.
  perform 1
     from public.telematics_connections c
     join public.organizations o on o.id = c.organization_id
    where c.organization_id = p_org and c.is_enabled and o.archived_at is null
      for share of c, o;
  if not found then
    return 0;
  end if;

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(p_rows) e
     where not exists (select 1 from public.drivers d where d.organization_id = p_org and d.id = (e.value ->> 'driver_id')::uuid)
  ) then
    raise exception 'driver_hos_driver_fk: a row names a driver outside the room'
      using errcode = '23503', constraint = 'driver_hos_driver_fk';
  end if;

  insert into public.driver_hos as h (organization_id, driver_id, duty_status, drive_remaining_min, shift_remaining_min,
                                      cycle_remaining_min, captured_at, received_at)
  select distinct on (r.driver_id)
         p_org, r.driver_id, r.duty_status, r.drive_remaining_min, r.shift_remaining_min,
         r.cycle_remaining_min, r.captured_at, pg_catalog.now()
    from (
      select (e.value ->> 'driver_id')::uuid as driver_id,
             e.value ->> 'duty_status' as duty_status,
             -- Through numeric: the validator accepts a whole-valued decimal such as 60.0.
             (e.value ->> 'drive_remaining_min')::numeric::int as drive_remaining_min,
             (e.value ->> 'shift_remaining_min')::numeric::int as shift_remaining_min,
             (e.value ->> 'cycle_remaining_min')::numeric::int as cycle_remaining_min,
             (e.value ->> 'captured_at')::timestamptz as captured_at,
             e.ordinality as n
        from pg_catalog.jsonb_array_elements(p_rows) with ordinality e
    ) r
   order by r.driver_id, r.captured_at desc, r.n desc
  on conflict (driver_id) do update set
    duty_status = excluded.duty_status,
    drive_remaining_min = excluded.drive_remaining_min,
    shift_remaining_min = excluded.shift_remaining_min,
    cycle_remaining_min = excluded.cycle_remaining_min,
    captured_at = excluded.captured_at,
    received_at = excluded.received_at
  where h.organization_id = excluded.organization_id
    and h.captured_at <= excluded.captured_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.telematics_json_number(jsonb, numeric, numeric, boolean) from public, anon, authenticated;
revoke all on function public.telematics_json_instant(jsonb) from public, anon, authenticated;
revoke all on function public.telematics_position_problem(jsonb) from public, anon, authenticated;
revoke all on function public.telematics_hos_problem(jsonb) from public, anon, authenticated;
revoke all on function public.upsert_truck_positions(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.upsert_driver_hos(uuid, jsonb) from public, anon, authenticated;
-- The validators are pure checks (no data access); the service role may call them to test input.
grant execute on function public.telematics_json_number(jsonb, numeric, numeric, boolean) to service_role;
grant execute on function public.telematics_json_instant(jsonb) to service_role;
grant execute on function public.telematics_position_problem(jsonb) to service_role;
grant execute on function public.telematics_hos_problem(jsonb) to service_role;
grant execute on function public.upsert_truck_positions(uuid, jsonb) to service_role;
grant execute on function public.upsert_driver_hos(uuid, jsonb) to service_role;

-- ── 5. Row level security and policies ─────────────────────────────────────

alter table public.telematics_connections enable row level security;
alter table public.truck_positions enable row level security;
alter table public.driver_hos enable row level security;

create policy "telematics_connections select" on public.telematics_connections
  for select to authenticated
  using (organization_id in (select public.module_org_ids('admin')));
create policy "telematics_connections insert" on public.telematics_connections
  for insert to authenticated
  with check (organization_id in (select public.admin_org_ids()));
create policy "telematics_connections update" on public.telematics_connections
  for update to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

-- Spec 10а.6: positions and hours are seen by dispatch and by loads.
create policy "truck_positions select" on public.truck_positions
  for select to authenticated
  using (organization_id in (select public.module_org_ids('dispatch'))
         or organization_id in (select public.module_org_ids('loads')));
create policy "driver_hos select" on public.driver_hos
  for select to authenticated
  using (organization_id in (select public.module_org_ids('dispatch'))
         or organization_id in (select public.module_org_ids('loads')));

-- ── 6. Table privileges ────────────────────────────────────────────────────

revoke all on table public.telematics_connections, public.truck_positions, public.driver_hos
  from public, anon, authenticated;

grant select (id, organization_id, provider, config, is_enabled, last_sync_at, last_attempt_at, last_error, last_error_code,
  capabilities, created_at, updated_at) on table public.telematics_connections to authenticated;
grant insert (organization_id, provider, config, is_enabled) on table public.telematics_connections to authenticated;
grant update (provider, config, is_enabled) on table public.telematics_connections to authenticated;

grant select on table public.truck_positions to authenticated;
grant select on table public.driver_hos to authenticated;

grant all on table public.telematics_connections, public.truck_positions, public.driver_hos to service_role;

-- ── 7. The live view ───────────────────────────────────────────────────────
-- Owner rights on purpose (see the header); security_barrier so no caller
-- filter is evaluated before the where clause. Every non-archived truck of the
-- room once: its open truck assignment (at most one, equipment_assignments_
-- truck_open_key), that driver's hours, the load it is on and its fix.
--
-- The load a truck is on (active_load_id; fix wave W3, final review B-I2) —
-- the same rule as src/lib/dispatch/truck-load.ts, which the simulator and the
-- sync use:
--   1. loads in assigned … at_receiver only (none: the truck may be free);
--   2. a load in transit (en_route_to_shipper … at_receiver) before an
--      assigned (planned) one;
--   3. then the earliest first pickup (appointment_start of the first pickup
--      stop by sequence), a load without one last;
--   4. then the smaller load id (uuid order).
-- Never updated_at: it is the optimistic lock column and changes on any edit.
--
-- The hours columns are the truck holder's (the equipment assignment). No
-- screen rates a load from them: a load's estimate uses its own driver's
-- driver_hos row (src/lib/dispatch/load-estimate.ts).

create view public.live_truck_list with (security_invoker = false, security_barrier = true) as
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
  h.captured_at as hos_captured_at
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

-- ── 8. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_truck uuid;
  v_driver uuid;
  v_n int;
begin
  -- anon: nothing on the tables and the view; authenticated: no truncate, references, trigger.
  foreach t in array array['public.telematics_connections', 'public.truck_positions', 'public.driver_hos', 'public.live_truck_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger')
       or has_any_column_privilege('anon', t, 'select,insert,update,references') then
      raise exception '0009: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0009: authenticated has delete, truncate, references or trigger on %', t;
    end if;
  end loop;

  -- Functions: no client executes any of them; the service role executes the four entry points.
  foreach t in array array[
    'public.set_room_secret(uuid, text, text)', 'public.get_room_secret(uuid, text)', 'public.has_room_secret(uuid, text)',
    'public.drop_room_secrets()', 'public.upsert_truck_positions(uuid, jsonb)', 'public.upsert_driver_hos(uuid, jsonb)',
    'public.telematics_json_number(jsonb, numeric, numeric, boolean)', 'public.telematics_json_instant(jsonb)',
    'public.telematics_position_problem(jsonb)', 'public.telematics_hos_problem(jsonb)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0009: a client role may execute %', t;
    end if;
  end loop;
  foreach t in array array['public.set_room_secret(uuid, text, text)', 'public.get_room_secret(uuid, text)', 'public.has_room_secret(uuid, text)',
                           'public.upsert_truck_positions(uuid, jsonb)', 'public.upsert_driver_hos(uuid, jsonb)'] loop
    if not has_function_privilege('service_role', t, 'execute') then
      raise exception '0009: service_role cannot execute %', t;
    end if;
  end loop;
  foreach t in array array['public.set_room_secret(uuid, text, text)', 'public.get_room_secret(uuid, text)', 'public.has_room_secret(uuid, text)',
                           'public.drop_room_secrets()', 'public.upsert_truck_positions(uuid, jsonb)', 'public.upsert_driver_hos(uuid, jsonb)'] loop
    if not exists (select 1 from pg_proc p where p.oid = t::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0009: % must be security definer with search_path = ''''', t;
    end if;
  end loop;

  -- The vault schema stays out of client reach.
  foreach r in array array['anon', 'authenticated'] loop
    if has_schema_privilege(r, 'vault', 'usage')
       or has_table_privilege(r, 'vault.secrets', 'select,insert,update,delete')
       or has_table_privilege(r, 'vault.decrypted_secrets', 'select') then
      raise exception '0009: % has a privilege on vault', r;
    end if;
  end loop;

  -- Connection columns: the sync state is not even readable; clients write provider, config, is_enabled only.
  foreach r in array array['feed_cursor', 'sync_started_at', 'sync_claim', 'retry_after'] loop
    if has_column_privilege('authenticated', 'public.telematics_connections', r, 'select,insert,update') then
      raise exception '0009: authenticated has a privilege on telematics_connections.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'organization_id', 'last_sync_at', 'last_attempt_at', 'last_error', 'last_error_code', 'capabilities', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.telematics_connections', r, 'update') then
      raise exception '0009: authenticated may update telematics_connections.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'last_sync_at', 'last_attempt_at', 'last_error', 'last_error_code', 'capabilities', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.telematics_connections', r, 'insert') then
      raise exception '0009: authenticated may insert telematics_connections.%', r;
    end if;
  end loop;
  if not (has_column_privilege('authenticated', 'public.telematics_connections', 'config', 'update')
          and has_column_privilege('authenticated', 'public.telematics_connections', 'is_enabled', 'insert')
          and has_column_privilege('authenticated', 'public.telematics_connections', 'last_error', 'select')) then
    raise exception '0009: a settings column is missing for authenticated';
  end if;
  -- Positions and hours: read only for clients.
  foreach t in array array['public.truck_positions', 'public.driver_hos', 'public.live_truck_list'] loop
    if has_table_privilege('authenticated', t, 'insert,update,delete') or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0009: authenticated may write %', t;
    end if;
  end loop;

  -- The view: owner rights with a barrier, organization_id exposed.
  if not exists (
    select 1 from pg_class c
     where c.oid = 'public.live_truck_list'::regclass and c.relkind = 'v'
       and 'security_barrier=true' = any (c.reloptions) and 'security_invoker=false' = any (c.reloptions)
  ) then
    raise exception '0009: live_truck_list must be security_invoker=false and security_barrier=true';
  end if;

  -- Behaviour, in a throwaway room (deleted at the end, with its secrets).
  insert into public.organizations (name) values ('0009 self-test') returning id into v_org;

  -- Secrets: round trip, overwrite, blank deletes the Vault row (the preferred path, not the fallback).
  if public.has_room_secret(v_org, 'samsara_token') then
    raise exception '0009: has_room_secret is true without a secret';
  end if;
  perform public.set_room_secret(v_org, 'samsara_token', 'self-test-token');
  if public.get_room_secret(v_org, 'samsara_token') is distinct from 'self-test-token'
     or not public.has_room_secret(v_org, 'samsara_token') then
    raise exception '0009: secret round trip failed';
  end if;
  perform public.set_room_secret(v_org, 'samsara_token', 'self-test-token-2');
  if public.get_room_secret(v_org, 'samsara_token') is distinct from 'self-test-token-2'
     or (select count(*) from vault.secrets s where s.name = 'room:' || v_org::text || ':samsara_token') <> 1 then
    raise exception '0009: secret overwrite failed';
  end if;
  perform public.set_room_secret(v_org, 'samsara_token', '  ');
  if public.get_room_secret(v_org, 'samsara_token') is not null
     or exists (select 1 from vault.secrets s where s.name = 'room:' || v_org::text || ':samsara_token') then
    raise exception '0009: a blank secret must delete the Vault row';
  end if;
  begin
    perform public.set_room_secret(v_org, '../x', 'self-test-token');
    raise exception '0009: a malformed secret name was accepted';
  exception when raise_exception then
    if sqlerrm <> 'invalid_secret_name' then raise; end if;
  end;

  -- Positions: written only with an enabled connection; an older fix is skipped.
  insert into public.trucks (organization_id, unit_number) values (v_org, 'SELFTEST1') returning id into v_truck;
  insert into public.drivers (organization_id, driver_number, first_name, last_name) values (v_org, 'SELFTEST1', 'Self', 'Test') returning id into v_driver;
  v_n := public.upsert_truck_positions(v_org, jsonb_build_array(jsonb_build_object(
    'truck_id', v_truck, 'lat', 41.5, 'lng', -88.1, 'located_at', '2026-01-01T15:00:00Z', 'external_vehicle_id', 'st1')));
  if v_n <> 0 then
    raise exception '0009: a position was written without a connection';
  end if;
  insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);
  v_n := public.upsert_truck_positions(v_org, jsonb_build_array(jsonb_build_object(
    'truck_id', v_truck, 'lat', 41.5, 'lng', -88.1, 'located_at', '2026-01-01T15:00:00Z', 'external_vehicle_id', 'st1')));
  if v_n <> 1 then
    raise exception '0009: a position was not written';
  end if;
  v_n := public.upsert_truck_positions(v_org, jsonb_build_array(jsonb_build_object(
    'truck_id', v_truck, 'lat', 1, 'lng', 1, 'located_at', '2026-01-01T14:00:00Z', 'external_vehicle_id', 'st1')));
  if v_n <> 0 or (select p.lat from public.truck_positions p where p.truck_id = v_truck) <> 41.5 then
    raise exception '0009: an older fix overwrote a newer one';
  end if;
  v_n := public.upsert_driver_hos(v_org, jsonb_build_array(jsonb_build_object(
    'driver_id', v_driver, 'duty_status', 'on_duty', 'captured_at', '2026-01-01T15:00:00Z')));
  if v_n <> 1 then
    raise exception '0009: an hours snapshot was not written';
  end if;
  if public.telematics_position_problem('{"truck_id": "x"}'::jsonb) is distinct from 'truck_id'
     or public.telematics_hos_problem('[]'::jsonb) is distinct from 'not an object'
     or public.telematics_json_instant('"now"'::jsonb)
     or public.telematics_json_number('"5"'::jsonb, 0, 10, false) then
    raise exception '0009: a validator accepts bad input';
  end if;

  perform public.set_room_secret(v_org, 'samsara_token', 'self-test-token');
  delete from public.organizations where id = v_org;
  if exists (select 1 from vault.secrets s where s.name like 'room:' || v_org::text || ':%') then
    raise exception '0009: a deleted room kept its secrets';
  end if;
end $$;

-- ── 8b. Self-test of the view's truck-load rule (fix wave W3) ──────────────
-- The view gates on the caller, so this test reads it as a platform
-- administrator with a real session: a throwaway auth user, its session and
-- platform_admins row, and request.jwt.claims for this transaction only — all
-- removed at the end. The fixture is the one of src/lib/dispatch/truck-load.test.ts
-- and of qa-rls (liveTruckLoadRuleCase). Without the right to write auth.users
-- and auth.sessions the test is skipped with a warning (qa:rls still covers it).
do $$
declare
  v_org uuid;
  v_customer uuid;
  v_place uuid;
  v_driver uuid;
  v_ta uuid;
  v_tb uuid;
  v_tc uuid;
  v_td uuid;
  v_a1 uuid;
  v_a2 uuid;
  v_b1 uuid;
  v_b2 uuid;
  v_c1 uuid;
  v_c2 uuid;
  v_uid uuid := pg_catalog.gen_random_uuid();
  v_sid uuid := pg_catalog.gen_random_uuid();
  v_row record;
begin
  if not (has_table_privilege('auth.users', 'insert') and has_table_privilege('auth.users', 'delete')
          and has_table_privilege('auth.sessions', 'insert')) then
    raise warning '0009: % cannot write auth.users or auth.sessions; the live_truck_list truck-load self-test is skipped', current_user;
    return;
  end if;

  insert into public.organizations (name) values ('0009 truck-load self-test') returning id into v_org;
  insert into public.customers (organization_id, name) values (v_org, 'Self-test customer') returning id into v_customer;
  insert into public.places (organization_id, name, address_line1, city, state, timezone)
    values (v_org, 'Self-test place', '1 Main St', 'Joliet', 'IL', 'America/Chicago') returning id into v_place;
  insert into public.drivers (organization_id, driver_number, first_name, last_name) values (v_org, 'RULETEST1', 'Rule', 'Test') returning id into v_driver;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'RULE-A') returning id into v_ta;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'RULE-B') returning id into v_tb;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'RULE-C') returning id into v_tc;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'RULE-D') returning id into v_td;
  insert into public.equipment_assignments (organization_id, driver_id, asset_type, truck_id) values (v_org, v_driver, 'truck', v_td);

  -- Truck A: a load in transit, then a planned one with an earlier first pickup.
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status)
    values (v_org, v_customer, v_driver, v_ta, 'en_route_to_receiver') returning id into v_a1;
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status)
    values (v_org, v_customer, v_driver, v_ta, 'assigned') returning id into v_a2;
  -- Truck B: two planned loads: the earlier first pickup.
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status)
    values (v_org, v_customer, v_driver, v_tb, 'assigned') returning id into v_b1;
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status)
    values (v_org, v_customer, v_driver, v_tb, 'assigned') returning id into v_b2;
  -- Truck C: two planned loads with the same first pickup: the smaller id.
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status)
    values (v_org, v_customer, v_driver, v_tc, 'assigned') returning id into v_c1;
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status)
    values (v_org, v_customer, v_driver, v_tc, 'assigned') returning id into v_c2;
  -- Truck D: only a delivered and a cancelled load, and a driver: free.
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status, delivered_at)
    values (v_org, v_customer, v_driver, v_td, 'delivered', pg_catalog.now());
  insert into public.loads (organization_id, customer_id, driver_id, truck_id, status, cancelled_at)
    values (v_org, v_customer, v_driver, v_td, 'cancelled', pg_catalog.now());
  insert into public.load_stops (organization_id, load_id, sequence, stop_type, place_id, appointment_start) values
    (v_org, v_a1, 1, 'pickup', v_place, '2026-11-14T08:00:00Z'), (v_org, v_a1, 2, 'delivery', v_place, '2026-11-15T08:00:00Z'),
    (v_org, v_a2, 1, 'pickup', v_place, '2026-11-13T08:00:00Z'), (v_org, v_a2, 2, 'delivery', v_place, '2026-11-16T08:00:00Z'),
    (v_org, v_b1, 1, 'pickup', v_place, '2026-11-18T08:00:00Z'), (v_org, v_b1, 2, 'delivery', v_place, '2026-11-19T08:00:00Z'),
    (v_org, v_b2, 1, 'pickup', v_place, '2026-11-17T08:00:00Z'), (v_org, v_b2, 2, 'delivery', v_place, '2026-11-20T08:00:00Z'),
    (v_org, v_c1, 1, 'pickup', v_place, '2026-11-17T08:00:00Z'), (v_org, v_c1, 2, 'delivery', v_place, '2026-11-18T08:00:00Z'),
    (v_org, v_c2, 1, 'pickup', v_place, '2026-11-17T08:00:00Z'), (v_org, v_c2, 2, 'delivery', v_place, '2026-11-18T08:00:00Z');

  insert into auth.users (id, email) values (v_uid, '0009-truck-load-' || v_uid::text || '@example.invalid');
  insert into auth.sessions (id, user_id) values (v_sid, v_uid);
  insert into public.platform_admins (user_id) values (v_uid);
  perform pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', v_uid, 'role', 'authenticated', 'aal', 'aal1', 'session_id', v_sid)::text, true);
  if public.verified_uid() is distinct from v_uid then
    raise exception '0009: the truck-load self-test could not sign in';
  end if;

  for v_row in select v.truck_id, v.active_load_id, v.is_free from public.live_truck_list v where v.organization_id = v_org loop
    if (v_row.truck_id = v_ta and (v_row.active_load_id is distinct from v_a1 or v_row.is_free))
       or (v_row.truck_id = v_tb and v_row.active_load_id is distinct from v_b2)
       or (v_row.truck_id = v_tc and v_row.active_load_id is distinct from least(v_c1, v_c2))
       or (v_row.truck_id = v_td and (v_row.active_load_id is not null or not v_row.is_free)) then
      raise exception '0009: live_truck_list chose the wrong load for a truck: %', pg_catalog.row_to_json(v_row);
    end if;
  end loop;
  if (select pg_catalog.count(*) from public.live_truck_list v where v.organization_id = v_org) <> 4 then
    raise exception '0009: the truck-load self-test did not see its four trucks';
  end if;
  -- L1 delivered: the planned load becomes the truck's load.
  update public.loads set status = 'delivered', delivered_at = pg_catalog.now() where id = v_a1;
  if (select v.active_load_id from public.live_truck_list v where v.organization_id = v_org and v.truck_id = v_ta) is distinct from v_a2 then
    raise exception '0009: live_truck_list did not move to the planned load after delivery';
  end if;

  perform pg_catalog.set_config('request.jwt.claims', '', true);
  -- Events first: the delivery above names the self-test user as its actor, and events are append-only.
  delete from public.load_status_events where organization_id = v_org;
  delete from auth.users where id = v_uid;
  delete from public.organizations where id = v_org;
  if exists (select 1 from public.platform_admins a where a.user_id = v_uid) or exists (select 1 from auth.sessions s where s.id = v_sid) then
    raise exception '0009: the truck-load self-test left its session behind';
  end if;
end $$;

-- ── 9. Sync ────────────────────────────────────────────────────────────────
-- The cron sweep and "Sync now" (src/lib/telematics/sync-core.ts) run with the
-- service key across rooms, one room at a time. These functions are their only
-- handles on the connection row's sync state; only the service role may call
-- them. A room counts as enabled when its connection is enabled and the room
-- is not archived: the same rule as the write gate of the upsert functions.
--
-- A run holds the room by a claim id (sync_claim) for at most 2 minutes; its
-- finish names that id and changes nothing once the claim is no longer the
-- row's (an expired lease taken over by a newer run, or a settings reset).
-- Cooldowns count from the last attempt (last_attempt_at, set by every finish
-- that held the claim, else last_sync_at): 55 seconds for an automatic claim,
-- 20 seconds for "Sync now". retry_after (a 429's delay; 15 minutes after auth
-- or no_token) refuses automatic claims, and manual ones only after a 429.

-- The sweep's room list: enabled connections of live rooms, ordered by room.
create or replace function public.telematics_enabled_rooms()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.organization_id
    from public.telematics_connections c
    join public.organizations o on o.id = c.organization_id
   where c.is_enabled and o.archived_at is null
   order by c.organization_id;
$$;

-- Claims room p_org for one sync run: the new claim id, or null when not
-- claimed. One update statement: of two racing calls the second waits for the
-- first's row lock, re-reads the row and no longer matches, so exactly one wins.
create or replace function public.claim_telematics_sync(p_org uuid, p_manual boolean default false)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  update public.telematics_connections c
     set sync_started_at = pg_catalog.now(),
         sync_claim = pg_catalog.gen_random_uuid()
   where c.organization_id = p_org
     and c.is_enabled
     and exists (select 1 from public.organizations o where o.id = p_org and o.archived_at is null)
     -- Free, or held longer than 2 minutes (abandoned by a crashed run).
     and (c.sync_claim is null or c.sync_started_at is null or c.sync_started_at < pg_catalog.now() - interval '2 minutes')
     -- The provider said wait: binding on every automatic claim; on a manual one only after a 429.
     and (c.retry_after is null or c.retry_after <= pg_catalog.now()
          or (coalesce(p_manual, false) and c.last_error_code is distinct from 'rate_limited'))
     and (coalesce(c.last_attempt_at, c.last_sync_at) is null
          or coalesce(c.last_attempt_at, c.last_sync_at) < pg_catalog.now()
             - case when coalesce(p_manual, false) then interval '20 seconds' else interval '55 seconds' end)
  returning c.sync_claim;
$$;

-- Ends the run holding claim p_claim of room p_org; false (and nothing
-- changed) when that claim is no longer the row's. Releases the claim and
-- stamps last_attempt_at. On success: last_sync_at = now, the error cleared.
-- On failure: the code (one of the checked list, else 'internal') and the text,
-- cleaned of control characters and cut to 300 characters. The cursor is
-- stored whenever a usable one is given (the caller passes it only once the
-- rows it produced are written), else the stored one stays. retry_after: 15
-- minutes after auth or no_token, else now + p_retry_after_sec (0..3600) when
-- given, else cleared. Capabilities are replaced only by a report of the
-- table's shape; anything else is ignored, so a finish never fails on its
-- inputs. The text is built by the caller from the code, never by a provider.
create or replace function public.finish_telematics_sync(
  p_org uuid,
  p_claim uuid,
  p_ok boolean,
  p_code text,
  p_error text,
  p_cursor text,
  p_retry_after_sec numeric,
  p_capabilities jsonb
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ok boolean := coalesce(p_ok, false);
  v_code text := case
    when p_code in ('auth', 'licence', 'rate_limited', 'unavailable', 'bad_response', 'no_token', 'internal') then p_code
    else 'internal' end;
  v_error text := nullif(pg_catalog.btrim(pg_catalog.left(pg_catalog.regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]+', ' ', 'g'), 300)), '');
  v_cursor text := case when pg_catalog.length(p_cursor) between 1 and 2048 then p_cursor end;
  v_wait numeric;
  -- The same shape as telematics_connections_capabilities_shape.
  v_caps jsonb := case
    when p_capabilities is not null and pg_catalog.jsonb_typeof(p_capabilities) = 'object'
         and (p_capabilities - array['vehicles', 'gps', 'hos']) = '{}'::jsonb
         and p_capabilities ?& array['vehicles', 'gps', 'hos']
         and coalesce(pg_catalog.jsonb_path_match(p_capabilities,
               'strict $.vehicles.type() == "number" && $.vehicles >= 0 && $.vehicles == $.vehicles.floor()
                && ($.gps == "available" || $.gps == "not_licensed" || $.gps == "not_supported")
                && ($.hos == "available" || $.hos == "not_licensed" || $.hos == "not_supported")', '{}', true), false)
    then p_capabilities end;
begin
  if p_claim is null then
    return false;
  end if;
  v_wait := case
    when not v_ok and v_code in ('auth', 'no_token') then 900
    when p_retry_after_sec is null or p_retry_after_sec = 'NaN'::numeric then null
    else least(greatest(p_retry_after_sec, 0), 3600) end;
  update public.telematics_connections c
     set sync_started_at = null,
         sync_claim = null,
         last_attempt_at = pg_catalog.now(),
         last_sync_at = case when v_ok then pg_catalog.now() else c.last_sync_at end,
         last_error = case when v_ok then null else v_error end,
         last_error_code = case when v_ok then null else v_code end,
         feed_cursor = coalesce(v_cursor, c.feed_cursor),
         retry_after = case when v_wait is null then null else pg_catalog.now() + v_wait * interval '1 second' end,
         capabilities = coalesce(v_caps, c.capabilities)
   where c.organization_id = p_org
     and c.sync_claim = p_claim;
  return found;
end;
$$;

-- For the settings screen (through the service client, after its own admin
-- guard), when the provider, base URL or token changes: forgets the old
-- provider's cursor, wait, error and capability report, drops a running claim
-- so that run's finish changes nothing, and deletes room p_org's truck
-- positions and driver hours (fix wave W3, final review B-I3): they were
-- written under the old provider or account and must never be mixed with the
-- new one's (an old fix would also hold back a new provider's older one).
-- Until the next sync the room's live screens read "No live data". Only that
-- room's rows; no other room is touched.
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
         sync_started_at = null
   where c.organization_id = p_org;
  delete from public.truck_positions p where p.organization_id = p_org;
  delete from public.driver_hos h where h.organization_id = p_org;
$$;

revoke all on function public.telematics_enabled_rooms() from public, anon, authenticated;
revoke all on function public.claim_telematics_sync(uuid, boolean) from public, anon, authenticated;
revoke all on function public.finish_telematics_sync(uuid, uuid, boolean, text, text, text, numeric, jsonb) from public, anon, authenticated;
revoke all on function public.reset_telematics_sync(uuid) from public, anon, authenticated;
grant execute on function public.telematics_enabled_rooms() to service_role;
grant execute on function public.claim_telematics_sync(uuid, boolean) to service_role;
grant execute on function public.finish_telematics_sync(uuid, uuid, boolean, text, text, text, numeric, jsonb) to service_role;
grant execute on function public.reset_telematics_sync(uuid) to service_role;

-- Self-tests of this section and of the review fixes, in a throwaway room.
do $$
declare
  t text;
  v_org uuid;
  v_truck uuid;
  v_driver uuid;
  v_n int;
  v_a uuid;
  v_b uuid;
  v_row record;
  v_other uuid;
  v_other_truck uuid;
  v_other_driver uuid;
begin
  foreach t in array array['public.telematics_enabled_rooms()', 'public.claim_telematics_sync(uuid, boolean)',
                           'public.finish_telematics_sync(uuid, uuid, boolean, text, text, text, numeric, jsonb)',
                           'public.reset_telematics_sync(uuid)', 'public.has_room_secret(uuid, text)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute')
       or has_function_privilege('public', t, 'execute') then
      raise exception '0009: a client role may execute %', t;
    end if;
    if not has_function_privilege('service_role', t, 'execute') then
      raise exception '0009: service_role cannot execute %', t;
    end if;
    if not exists (select 1 from pg_proc p where p.oid = t::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0009: % must be security definer with search_path = ''''', t;
    end if;
  end loop;

  insert into public.organizations (name) values ('0009 sync self-test') returning id into v_org;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'SYNCTEST1') returning id into v_truck;
  insert into public.drivers (organization_id, driver_number, first_name, last_name) values (v_org, 'SYNCTEST1', 'Sync', 'Test') returning id into v_driver;
  insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_org, 'simulator', true);

  -- Whole-valued decimals pass the validator and are stored (the cast goes through numeric).
  v_n := public.upsert_truck_positions(v_org, ('[{"truck_id": "' || v_truck || '", "lat": 41.5, "lng": -88.1, "heading_deg": 359.0,
    "located_at": "2026-01-01T15:00:00Z", "external_vehicle_id": "st1"}]')::jsonb);
  if v_n <> 1 or (select p.heading_deg from public.truck_positions p where p.truck_id = v_truck) <> 359 then
    raise exception '0009: a whole-valued decimal heading was not stored';
  end if;
  v_n := public.upsert_driver_hos(v_org, ('[{"driver_id": "' || v_driver || '", "duty_status": "driving", "drive_remaining_min": 60.0,
    "shift_remaining_min": 120.00, "cycle_remaining_min": 3000.0, "captured_at": "2026-01-01T15:00:00Z"}]')::jsonb);
  if v_n <> 1 or (select h.drive_remaining_min from public.driver_hos h where h.driver_id = v_driver) <> 60 then
    raise exception '0009: whole-valued decimal minutes were not stored';
  end if;

  -- Claims: one per run, named on finish.
  if v_org not in (select public.telematics_enabled_rooms()) then
    raise exception '0009: an enabled room is not listed';
  end if;
  v_a := public.claim_telematics_sync(v_org);
  if v_a is null or public.claim_telematics_sync(v_org, true) is not null then
    raise exception '0009: claim is not exclusive';
  end if;
  -- The lease expires; a newer run claims; the old run's finish changes nothing.
  update public.telematics_connections set sync_started_at = pg_catalog.now() - interval '3 minutes' where organization_id = v_org;
  v_b := public.claim_telematics_sync(v_org);
  if v_b is null or v_b = v_a then
    raise exception '0009: an expired lease was not taken over';
  end if;
  if public.finish_telematics_sync(v_org, v_a, true, null, null, 'stale-cursor', null, null)
     or (select c.sync_claim from public.telematics_connections c where c.organization_id = v_org) is distinct from v_b
     or (select c.feed_cursor from public.telematics_connections c where c.organization_id = v_org) is not null then
    raise exception '0009: a stale finish changed the row';
  end if;
  if not public.finish_telematics_sync(v_org, v_b, false, 'rate_limited', 'Slow down', null, 30, '{"vehicles": "x"}') then
    raise exception '0009: the holder could not finish';
  end if;
  select * into v_row from public.telematics_connections c where c.organization_id = v_org;
  if v_row.sync_claim is not null or v_row.sync_started_at is not null or v_row.last_error_code <> 'rate_limited'
     or v_row.retry_after is null or v_row.last_attempt_at is null or v_row.capabilities is not null
     or public.claim_telematics_sync(v_org, true) is not null then
    raise exception '0009: a failed finish is wrong';
  end if;
  -- auth waits 15 minutes for automatic claims, not for "Sync now" (after its 20 seconds).
  update public.telematics_connections set retry_after = null, last_attempt_at = null where organization_id = v_org;
  v_a := public.claim_telematics_sync(v_org);
  perform public.finish_telematics_sync(v_org, v_a, false, 'auth', 'x', 'cursor-0', null, null);
  select * into v_row from public.telematics_connections c where c.organization_id = v_org;
  if v_row.retry_after < pg_catalog.now() + interval '14 minutes' or v_row.feed_cursor is distinct from 'cursor-0' then
    raise exception '0009: auth did not wait 15 minutes, or a failed finish dropped its cursor';
  end if;
  update public.telematics_connections set last_attempt_at = pg_catalog.now() - interval '30 seconds' where organization_id = v_org;
  if public.claim_telematics_sync(v_org) is not null then
    raise exception '0009: an automatic claim ignored retry_after';
  end if;
  v_a := public.claim_telematics_sync(v_org, true);
  if v_a is null then
    raise exception '0009: Sync now was refused after auth';
  end if;
  perform public.finish_telematics_sync(v_org, v_a, true, null, null, 'cursor-1', null, '{"vehicles": 1, "gps": "available", "hos": "available"}');
  select * into v_row from public.telematics_connections c where c.organization_id = v_org;
  if v_row.sync_claim is not null or v_row.last_sync_at is null or v_row.last_error_code is not null or v_row.retry_after is not null
     or v_row.feed_cursor <> 'cursor-1' or v_row.capabilities ->> 'hos' <> 'available' then
    raise exception '0009: a successful finish is wrong';
  end if;
  -- reset clears the sync state and makes a running claim stale.
  -- It also deletes the room's positions and hours, and only that room's (fix wave W3).
  insert into public.organizations (name) values ('0009 sync self-test other room') returning id into v_other;
  insert into public.trucks (organization_id, unit_number) values (v_other, 'SYNCTEST2') returning id into v_other_truck;
  insert into public.drivers (organization_id, driver_number, first_name, last_name) values (v_other, 'SYNCTEST2', 'Other', 'Room') returning id into v_other_driver;
  insert into public.telematics_connections (organization_id, provider, is_enabled) values (v_other, 'simulator', true);
  if public.upsert_truck_positions(v_other, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
       'truck_id', v_other_truck, 'lat', 41.5, 'lng', -88.1, 'located_at', '2026-01-01T15:00:00Z', 'external_vehicle_id', 'st2'))) <> 1
     or public.upsert_driver_hos(v_other, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
       'driver_id', v_other_driver, 'duty_status', 'driving', 'captured_at', '2026-01-01T15:00:00Z'))) <> 1 then
    raise exception '0009: the other room''s position or hours were not written';
  end if;
  if (select pg_catalog.count(*) from public.truck_positions p where p.organization_id = v_org) <> 1
     or (select pg_catalog.count(*) from public.driver_hos h where h.organization_id = v_org) <> 1 then
    raise exception '0009: the reset test needs a position and an hours row in its room';
  end if;
  update public.telematics_connections set last_attempt_at = null, last_sync_at = null where organization_id = v_org;
  v_a := public.claim_telematics_sync(v_org);
  perform public.reset_telematics_sync(v_org);
  select * into v_row from public.telematics_connections c where c.organization_id = v_org;
  if v_row.feed_cursor is not null or v_row.capabilities is not null or v_row.sync_claim is not null
     or public.finish_telematics_sync(v_org, v_a, true, null, null, 'after-reset', null, null) then
    raise exception '0009: reset_telematics_sync is wrong';
  end if;
  if exists (select 1 from public.truck_positions p where p.organization_id = v_org)
     or exists (select 1 from public.driver_hos h where h.organization_id = v_org) then
    raise exception '0009: reset_telematics_sync kept the room''s positions or hours';
  end if;
  if (select pg_catalog.count(*) from public.truck_positions p where p.organization_id = v_other) <> 1
     or (select pg_catalog.count(*) from public.driver_hos h where h.organization_id = v_other) <> 1 then
    raise exception '0009: reset_telematics_sync touched another room';
  end if;
  -- After the reset an older fix than the dropped one is accepted again (no stale row holds it back).
  if public.upsert_truck_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
       'truck_id', v_truck, 'lat', 41.4, 'lng', -88.0, 'located_at', '2025-12-31T15:00:00Z', 'external_vehicle_id', 'new-provider-1'))) <> 1 then
    raise exception '0009: after a reset a new provider''s fix was refused';
  end if;
  delete from public.organizations where id = v_other;

  -- An archived room is not enabled anywhere.
  update public.telematics_connections set last_sync_at = null, last_attempt_at = null where organization_id = v_org;
  update public.organizations set archived_at = pg_catalog.now() where id = v_org;
  if v_org in (select public.telematics_enabled_rooms()) or public.claim_telematics_sync(v_org, true) is not null
     or public.upsert_truck_positions(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'truck_id', v_truck, 'lat', 41.6, 'lng', -88.2, 'located_at', '2026-01-01T16:00:00Z', 'external_vehicle_id', 'st1'))) <> 0
     or public.upsert_driver_hos(v_org, pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'driver_id', v_driver, 'duty_status', 'off_duty', 'captured_at', '2026-01-01T16:00:00Z'))) <> 0 then
    raise exception '0009: an archived room is still treated as enabled';
  end if;

  delete from public.organizations where id = v_org;
end $$;

commit;
