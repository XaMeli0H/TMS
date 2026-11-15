-- 0003. Trailers (spec 5.6 "Парк"): the trucks table's twin for dry vans,
-- reefers and flatbeds.
--
-- Rights: read with trailers:view, insert and update with trailers:edit (the
-- 0001 helpers). No delete: a trailer is archived (archived_at) and restored.
-- Unit numbers are stored trimmed and upper-cased and are unique per room
-- among non-archived trailers, so restoring a trailer whose number was reused
-- fails with 23505 on trailers_unit_number_active_key. Plate states use
-- public.is_us_state from 0002.

begin;

-- ── 1. Table ───────────────────────────────────────────────────────────────

create table public.trailers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  unit_number text not null check (unit_number ~ '^[A-Z0-9-]{1,20}$'),
  status text not null default 'active' check (status in (
    'active', 'inactive', 'needs_repair', 'out_of_service', 'for_sale'
  )),
  equipment_type text not null default 'dry_van' check (equipment_type in (
    'dry_van', 'reefer', 'flatbed', 'other'
  )),
  vin text check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  make text check (length(make) <= 60),
  year int check (year between 1980 and 2100),
  plate_number text check (length(plate_number) <= 12),
  plate_state text check (plate_state is null or public.is_us_state(plate_state)),
  ownership text not null default 'owned' check (ownership in (
    'owned', 'financed', 'operating_lease', 'trip_lease', 'owner_operator'
  )),
  vendor text check (length(vendor) <= 100),
  length_ft int check (length_ft between 10 and 60),
  annual_inspection_expires_on date,
  registration_expires_on date,
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of composite foreign keys (organization_id, trailer_id) from equipment assignments and loads.
  unique (organization_id, id)
);

create unique index trailers_unit_number_active_key
  on public.trailers (organization_id, unit_number) where archived_at is null;
-- A VIN is one vehicle (fix wave D): unique per room among non-archived trailers.
-- The column check keeps it upper-case, 17 characters and without spaces, so
-- the plain value is the case- and space-insensitive one; an empty VIN is
-- null (the form stores no empty string) and never a duplicate. Restoring a
-- trailer whose VIN was reused fails with 23505 on trailers_vin_active_key.
create unique index trailers_vin_active_key
  on public.trailers (organization_id, vin) where archived_at is null and vin is not null;

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger trailers_set_updated_at
  before update on public.trailers
  for each row execute function public.set_updated_at();
create trigger trailers_prevent_org_change
  before update on public.trailers
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security and policies ─────────────────────────────────────

alter table public.trailers enable row level security;

create policy "trailers select" on public.trailers
  for select to authenticated
  using (organization_id in (select public.module_org_ids('trailers')));
create policy "trailers insert" on public.trailers
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('trailers')));
create policy "trailers update" on public.trailers
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('trailers')))
  with check (organization_id in (select public.edit_org_ids('trailers')));

-- ── 4. Table privileges ────────────────────────────────────────────────────
-- Column lists keep id and timestamps out of client hands; archived_at only by update.

revoke all on table public.trailers from public, anon, authenticated;
grant select on table public.trailers to authenticated;
grant insert (organization_id, unit_number, status, equipment_type, vin, make, year, plate_number, plate_state,
  ownership, vendor, length_ft, annual_inspection_expires_on, registration_expires_on, notes)
  on table public.trailers to authenticated;
grant update (unit_number, status, equipment_type, vin, make, year, plate_number, plate_state,
  ownership, vendor, length_ft, annual_inspection_expires_on, registration_expires_on, notes, archived_at)
  on table public.trailers to authenticated;
grant all on table public.trailers to service_role;

-- ── 5. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  r text;
begin
  if has_table_privilege('anon', 'public.trailers', 'select,insert,update,delete,truncate,references,trigger') then
    raise exception '0003: anon has a privilege on trailers';
  end if;
  if has_table_privilege('authenticated', 'public.trailers', 'delete,truncate,references,trigger') then
    raise exception '0003: authenticated may delete trailers';
  end if;
  foreach r in array array['id', 'organization_id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.trailers', r, 'update') then
      raise exception '0003: authenticated may update trailers.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'created_at', 'updated_at', 'archived_at'] loop
    if has_column_privilege('authenticated', 'public.trailers', r, 'insert') then
      raise exception '0003: authenticated may insert trailers.%', r;
    end if;
  end loop;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'trailers' and indexname = 'trailers_vin_active_key'
                  and indexdef like '%UNIQUE%(organization_id, vin)%archived_at IS NULL%') then
    raise exception '0003: trailers_vin_active_key missing or not unique per room among live trailers';
  end if;
end $$;

commit;
