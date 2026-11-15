-- 0002. Trucks (spec 5.6 "Парк") and the US state check shared by every
-- master-data table with a state column.
--
-- Rights: read with trucks:view, insert and update with trucks:edit (the
-- 0001 helpers). No delete: a truck is archived (archived_at) and restored.
-- Unit numbers are stored trimmed and upper-cased and are unique per room
-- among non-archived trucks, so restoring a truck whose number was reused
-- fails with 23505 on trucks_unit_number_active_key.

begin;

-- ── 1. Functions ───────────────────────────────────────────────────────────

-- The 50 states and DC, exact upper-case code (src/lib/format/us.ts lists the
-- same codes). Check constraints run it as the writing role, so authenticated
-- needs execute; it reads nothing.
create or replace function public.is_us_state(code text)
returns boolean language sql immutable set search_path = '' as $$
  select code = any (array[
    'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID',
    'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO',
    'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA',
    'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
  ]::text[]);
$$;

revoke all on function public.is_us_state(text) from public, anon, authenticated;
grant execute on function public.is_us_state(text) to authenticated, service_role;

-- ── 2. Table ───────────────────────────────────────────────────────────────

create table public.trucks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  unit_number text not null check (unit_number ~ '^[A-Z0-9-]{1,20}$'),
  status text not null default 'active' check (status in (
    'active', 'inactive', 'needs_repair', 'out_of_service', 'on_hold', 'for_sale'
  )),
  vin text check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  make text check (length(make) <= 60),
  model text check (length(model) <= 60),
  year int check (year between 1980 and 2100),
  plate_number text check (length(plate_number) <= 12),
  plate_state text check (plate_state is null or public.is_us_state(plate_state)),
  ownership text not null default 'owned' check (ownership in (
    'owned', 'financed', 'operating_lease', 'trip_lease', 'owner_operator'
  )),
  vendor text check (length(vendor) <= 100),
  odometer_mi numeric(10,1) check (odometer_mi >= 0),
  annual_inspection_expires_on date,
  registration_expires_on date,
  -- Link to the telematics provider's vehicle (Samsara id), set by hand or by the sync.
  external_vehicle_id text check (length(external_vehicle_id) <= 64),
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of composite foreign keys (organization_id, truck_id) from later tables.
  unique (organization_id, id)
);

create unique index trucks_unit_number_active_key
  on public.trucks (organization_id, unit_number) where archived_at is null;
-- A VIN is one vehicle (fix wave D): unique per room among non-archived trucks.
-- The column check keeps it upper-case, 17 characters and without spaces, so
-- the plain value is the case- and space-insensitive one; an empty VIN is
-- null (the form stores no empty string) and never a duplicate. Restoring a
-- truck whose VIN was reused fails with 23505 on trucks_vin_active_key.
create unique index trucks_vin_active_key
  on public.trucks (organization_id, vin) where archived_at is null and vin is not null;
create unique index trucks_external_vehicle_id_active_key
  on public.trucks (organization_id, external_vehicle_id) where archived_at is null and external_vehicle_id is not null;

-- ── 3. Triggers ────────────────────────────────────────────────────────────

create trigger trucks_set_updated_at
  before update on public.trucks
  for each row execute function public.set_updated_at();
create trigger trucks_prevent_org_change
  before update on public.trucks
  for each row execute function public.prevent_org_change();

-- ── 4. Row level security and policies ─────────────────────────────────────

alter table public.trucks enable row level security;

create policy "trucks select" on public.trucks
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trucks')));
create policy "trucks insert" on public.trucks
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('trucks')));
create policy "trucks update" on public.trucks
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('trucks')))
  with check (organization_id in (select public.edit_org_ids('trucks')));

-- ── 5. Table privileges ────────────────────────────────────────────────────
-- Column lists keep id and timestamps out of client hands; archived_at only by update.

revoke all on table public.trucks from public, anon, authenticated;
grant select on table public.trucks to authenticated;
grant insert (organization_id, unit_number, status, vin, make, model, year, plate_number, plate_state,
  ownership, vendor, odometer_mi, annual_inspection_expires_on, registration_expires_on,
  external_vehicle_id, notes) on table public.trucks to authenticated;
grant update (unit_number, status, vin, make, model, year, plate_number, plate_state,
  ownership, vendor, odometer_mi, annual_inspection_expires_on, registration_expires_on,
  external_vehicle_id, notes, archived_at) on table public.trucks to authenticated;
grant all on table public.trucks to service_role;

-- ── 6. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  r text;
begin
  if not (public.is_us_state('IL') and public.is_us_state('DC'))
     or public.is_us_state('il') or public.is_us_state('XX') or public.is_us_state('PR') then
    raise exception '0002: is_us_state answers wrongly';
  end if;
  if public.is_us_state(null) is not null then
    raise exception '0002: is_us_state(null) must be null so the column check treats it as unknown';
  end if;
  if has_function_privilege('anon', 'public.is_us_state(text)', 'execute') then
    raise exception '0002: anon may execute is_us_state';
  end if;
  if not has_function_privilege('authenticated', 'public.is_us_state(text)', 'execute') then
    raise exception '0002: authenticated cannot execute is_us_state; state checks would fail';
  end if;
  if has_table_privilege('anon', 'public.trucks', 'select,insert,update,delete,truncate,references,trigger') then
    raise exception '0002: anon has a privilege on trucks';
  end if;
  if has_table_privilege('authenticated', 'public.trucks', 'delete,truncate,references,trigger') then
    raise exception '0002: authenticated may delete trucks';
  end if;
  foreach r in array array['id', 'organization_id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.trucks', r, 'update') then
      raise exception '0002: authenticated may update trucks.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'created_at', 'updated_at', 'archived_at'] loop
    if has_column_privilege('authenticated', 'public.trucks', r, 'insert') then
      raise exception '0002: authenticated may insert trucks.%', r;
    end if;
  end loop;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'trucks' and indexname = 'trucks_vin_active_key'
                  and indexdef like '%UNIQUE%(organization_id, vin)%archived_at IS NULL%') then
    raise exception '0002: trucks_vin_active_key missing or not unique per room among live trucks';
  end if;
end $$;

commit;
