-- 0007. Places (spec 5.6, 10а.1): the pickup and delivery facilities the
-- carrier's trucks visit.
--
-- Rights: read with places:view, insert and update with places:edit (the 0001
-- helpers). No delete: a place is archived (archived_at) and restored.
-- Every place has an address and a time zone (the app fills it from the state,
-- spec 10а.1; stops are shown in this zone). Coordinates are optional but come
-- in pairs: a place without them gives no ETA. Loads (Phase 2) point at a
-- place through (organization_id, place_id), hence unique (organization_id, id).

begin;

-- ── 1. Table ───────────────────────────────────────────────────────────────

create table public.places (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (name = btrim(name) and length(name) between 1 and 200),
  address_line1 text not null check (address_line1 = btrim(address_line1) and length(address_line1) between 1 and 200),
  city text not null check (city = btrim(city) and length(city) between 1 and 100),
  state text not null check (public.is_us_state(state)),
  zip text check (zip ~ '^\d{5}(-\d{4})?$'),
  -- The contiguous US, Alaska and Hawaii (src/lib/places/model.ts has the same bounds).
  lat numeric(9,6) check (lat between 18 and 72),
  lng numeric(9,6) check (lng between -180 and -65),
  -- The same seven zones as organizations.timezone (US_TIMEZONES in src/lib/format/datetime.ts).
  timezone text not null check (timezone in (
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
    'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'
  )),
  geofence_radius_m int not null default 500 check (geofence_radius_m between 50 and 5000),
  is_banned boolean not null default false,
  overnight_parking text not null default 'unknown' check (overnight_parking in ('yes', 'no', 'unknown')),
  -- At most 10 tags of 1 to 30 characters, no commas (the form splits on them), no nulls.
  tags text[] not null default '{}' check (
    cardinality(tags) <= 10
    and array_position(tags, null) is null
    and position(',' in array_to_string(tags, '')) = 0
    and (cardinality(tags) = 0 or array_to_string(tags, ',') ~ '^[^,]{1,30}(,[^,]{1,30})*$')
  ),
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Both coordinates or neither.
  constraint places_coordinates_pair check ((lat is null) = (lng is null)),
  -- Target of composite foreign keys (organization_id, place_id) from later tables (load stops).
  unique (organization_id, id)
);

-- The list's default order (name) within a room.
create index places_organization_id_name_idx on public.places (organization_id, name);

-- ── 2. Triggers ────────────────────────────────────────────────────────────

create trigger places_set_updated_at
  before update on public.places
  for each row execute function public.set_updated_at();
create trigger places_prevent_org_change
  before update on public.places
  for each row execute function public.prevent_org_change();

-- ── 3. Row level security and policies ─────────────────────────────────────

alter table public.places enable row level security;

create policy "places select" on public.places
  for select to authenticated
  using (organization_id in (select public.module_org_ids('places')));
create policy "places insert" on public.places
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('places')));
create policy "places update" on public.places
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('places')))
  with check (organization_id in (select public.edit_org_ids('places')));

-- ── 4. Table privileges ────────────────────────────────────────────────────
-- Column lists keep id and timestamps out of client hands; archived_at only by update.

revoke all on table public.places from public, anon, authenticated;
grant select on table public.places to authenticated;
grant insert (organization_id, name, address_line1, city, state, zip, lat, lng, timezone,
  geofence_radius_m, is_banned, overnight_parking, tags, notes) on table public.places to authenticated;
grant update (name, address_line1, city, state, zip, lat, lng, timezone,
  geofence_radius_m, is_banned, overnight_parking, tags, notes, archived_at) on table public.places to authenticated;
grant all on table public.places to service_role;

-- ── 5. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  r text;
begin
  if has_table_privilege('anon', 'public.places', 'select,insert,update,delete,truncate,references,trigger') then
    raise exception '0007: anon has a privilege on places';
  end if;
  if has_table_privilege('authenticated', 'public.places', 'delete,truncate,references,trigger') then
    raise exception '0007: authenticated may delete places';
  end if;
  foreach r in array array['id', 'organization_id', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.places', r, 'update') then
      raise exception '0007: authenticated may update places.%', r;
    end if;
  end loop;
  foreach r in array array['id', 'created_at', 'updated_at', 'archived_at'] loop
    if has_column_privilege('authenticated', 'public.places', r, 'insert') then
      raise exception '0007: authenticated may insert places.%', r;
    end if;
  end loop;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.places'::regclass and contype = 'u'
      and conkey = array[
        (select attnum from pg_attribute where attrelid = 'public.places'::regclass and attname = 'organization_id'),
        (select attnum from pg_attribute where attrelid = 'public.places'::regclass and attname = 'id')
      ]::int2[]
  ) then
    raise exception '0007: places needs unique (organization_id, id) for composite references';
  end if;
end $$;

commit;
