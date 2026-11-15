-- 0004. Teams and drivers (spec 5.6 "Парк"), and the project's first views:
-- driver_list and team_list, the list sources of /drivers and /drivers/teams.
--
-- Rights: both tables belong to the drivers module: read with drivers:view,
-- insert and update with drivers:edit (the 0001 helpers). No delete: rows are
-- archived (archived_at) and restored.
--
-- References stay inside the room: every reference to another row is a
-- composite foreign key (organization_id, x_id) → x (organization_id, id), so
-- a row of room A can never point at a row of room B. Driver numbers are
-- stored trimmed and upper-cased and are unique per room among live drivers;
-- team names are unique per room (case-insensitive) among live teams.
--
-- Views are security_invoker: the caller's RLS on drivers, teams,
-- organization_members and profiles applies, exactly as if the caller ran the
-- query. A manager's name comes from profiles, which a member sees only for
-- active members of a shared room (shares_org_with): a deactivated manager's
-- name reads as null ("—" on screen), never as an error.

begin;

-- ── 1. Members as a reference target ──────────────────────────────────────
-- Target of the composite foreign keys (organization_id, *_member_id) below.

alter table public.organization_members
  add constraint organization_members_org_id_key unique (organization_id, id);

-- ── 2. Tables ──────────────────────────────────────────────────────────────

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (name = btrim(name) and length(name) between 1 and 100),
  manager_member_id uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of drivers_team_fk.
  unique (organization_id, id),
  -- A membership is never deleted by the app (deactivated instead); if one is, the team loses its manager, not its room.
  constraint teams_manager_fk foreign key (organization_id, manager_member_id)
    references public.organization_members (organization_id, id) on delete set null (manager_member_id)
);

create unique index teams_name_active_key
  on public.teams (organization_id, lower(name)) where archived_at is null;
create index teams_manager_idx on public.teams (organization_id, manager_member_id) where manager_member_id is not null;

create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_number text not null check (driver_number ~ '^[A-Z0-9-]{1,20}$'),
  first_name text not null check (length(first_name) between 1 and 60),
  last_name text not null check (length(last_name) between 1 and 60),
  status text not null default 'pre_hire' check (status in (
    'active', 'pre_hire', 'lead', 'suspended', 'terminated'
  )),
  driver_type text not null default 'company' check (driver_type in ('company', 'owner_operator')),
  phone text check (phone ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  email text check (length(email) <= 200 and email = lower(email) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  team_id uuid,
  fleet_manager_member_id uuid,
  -- The driver's own sign-in, for the driver app of a later phase; not written by clients yet.
  user_id uuid references auth.users (id) on delete set null,
  cdl_number text check (length(cdl_number) <= 30),
  cdl_state text check (cdl_state is null or public.is_us_state(cdl_state)),
  cdl_expires_on date,
  medical_card_expires_on date,
  hired_on date,
  terminated_on date,
  home_city text check (length(home_city) <= 100),
  home_state text check (home_state is null or public.is_us_state(home_state)),
  -- Link to the telematics provider's driver (Samsara id), set by hand or by the sync.
  external_driver_id text check (length(external_driver_id) <= 64),
  notes text check (length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target of composite foreign keys (organization_id, driver_id) from equipment assignments and loads.
  unique (organization_id, id),
  constraint drivers_terminated_on_required check (status <> 'terminated' or terminated_on is not null),
  constraint drivers_terminated_after_hire check (terminated_on is null or hired_on is null or terminated_on >= hired_on),
  -- An archived team still holds its drivers (the reference stays; the team filter offers live teams only).
  constraint drivers_team_fk foreign key (organization_id, team_id)
    references public.teams (organization_id, id),
  constraint drivers_fleet_manager_fk foreign key (organization_id, fleet_manager_member_id)
    references public.organization_members (organization_id, id) on delete set null (fleet_manager_member_id)
);

create unique index drivers_driver_number_active_key
  on public.drivers (organization_id, driver_number) where archived_at is null;
create unique index drivers_external_driver_id_active_key
  on public.drivers (organization_id, external_driver_id) where archived_at is null and external_driver_id is not null;
create index drivers_team_idx on public.drivers (organization_id, team_id) where team_id is not null;
create index drivers_fleet_manager_idx on public.drivers (organization_id, fleet_manager_member_id) where fleet_manager_member_id is not null;
create index drivers_user_idx on public.drivers (user_id) where user_id is not null;

-- ── 3. Triggers ────────────────────────────────────────────────────────────

create trigger teams_set_updated_at
  before update on public.teams
  for each row execute function public.set_updated_at();
create trigger teams_prevent_org_change
  before update on public.teams
  for each row execute function public.prevent_org_change();

create trigger drivers_set_updated_at
  before update on public.drivers
  for each row execute function public.set_updated_at();
create trigger drivers_prevent_org_change
  before update on public.drivers
  for each row execute function public.prevent_org_change();

-- ── 4. Row level security and policies ─────────────────────────────────────

alter table public.teams enable row level security;
alter table public.drivers enable row level security;

create policy "teams select" on public.teams
  for select to authenticated
  using (organization_id in (select public.module_org_ids('drivers')));
create policy "teams insert" on public.teams
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('drivers')));
create policy "teams update" on public.teams
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('drivers')))
  with check (organization_id in (select public.edit_org_ids('drivers')));

create policy "drivers select" on public.drivers
  for select to authenticated
  using (organization_id in (select public.module_org_ids('drivers')));
create policy "drivers insert" on public.drivers
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('drivers')));
create policy "drivers update" on public.drivers
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('drivers')))
  with check (organization_id in (select public.edit_org_ids('drivers')));

-- ── 5. Table privileges ────────────────────────────────────────────────────
-- Column lists keep id, timestamps and user_id out of client hands; archived_at only by update.

revoke all on table public.teams, public.drivers from public, anon, authenticated;

grant select on table public.teams to authenticated;
grant insert (organization_id, name, manager_member_id) on table public.teams to authenticated;
grant update (name, manager_member_id, archived_at) on table public.teams to authenticated;
grant all on table public.teams to service_role;

grant select on table public.drivers to authenticated;
grant insert (organization_id, driver_number, first_name, last_name, status, driver_type, phone, email, team_id,
  fleet_manager_member_id, cdl_number, cdl_state, cdl_expires_on, medical_card_expires_on, hired_on, terminated_on,
  home_city, home_state, external_driver_id, notes)
  on table public.drivers to authenticated;
grant update (driver_number, first_name, last_name, status, driver_type, phone, email, team_id,
  fleet_manager_member_id, cdl_number, cdl_state, cdl_expires_on, medical_card_expires_on, hired_on, terminated_on,
  home_city, home_state, external_driver_id, notes, archived_at)
  on table public.drivers to authenticated;
grant all on table public.drivers to service_role;

-- ── 6. Views ───────────────────────────────────────────────────────────────
-- List sources. Columns are listed one by one (not d.*), so a later
-- `create or replace view` can append columns at the end (Task 4 adds the
-- current truck and trailer) without the table's own columns shifting.
-- Joins carry organization_id, so a name never comes from another room.

create view public.driver_list with (security_invoker = true) as
select
  d.id,
  d.organization_id,
  d.driver_number,
  d.first_name,
  d.last_name,
  d.status,
  d.driver_type,
  d.phone,
  d.email,
  d.team_id,
  d.fleet_manager_member_id,
  d.user_id,
  d.cdl_number,
  d.cdl_state,
  d.cdl_expires_on,
  d.medical_card_expires_on,
  d.hired_on,
  d.terminated_on,
  d.home_city,
  d.home_state,
  d.external_driver_id,
  d.notes,
  d.archived_at,
  d.created_at,
  d.updated_at,
  t.name as team_name,
  fp.full_name as fleet_manager_name
from public.drivers d
left join public.teams t
  on t.organization_id = d.organization_id and t.id = d.team_id
left join public.organization_members fm
  on fm.organization_id = d.organization_id and fm.id = d.fleet_manager_member_id
left join public.profiles fp
  on fp.id = fm.user_id;

create view public.team_list with (security_invoker = true) as
select
  t.id,
  t.organization_id,
  t.name,
  t.manager_member_id,
  t.archived_at,
  t.created_at,
  t.updated_at,
  mp.full_name as manager_name,
  (select count(*)::int
     from public.drivers d
    where d.organization_id = t.organization_id and d.team_id = t.id and d.archived_at is null) as driver_count
from public.teams t
left join public.organization_members m
  on m.organization_id = t.organization_id and m.id = t.manager_member_id
left join public.profiles mp
  on mp.id = m.user_id;

revoke all on table public.driver_list, public.team_list from public, anon, authenticated;
grant select on table public.driver_list to authenticated;
grant select on table public.team_list to authenticated;
grant all on table public.driver_list, public.team_list to service_role;

-- ── 7. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
begin
  foreach t in array array['public.teams', 'public.drivers', 'public.driver_list', 'public.team_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0004: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0004: authenticated may delete %', t;
    end if;
  end loop;
  foreach t in array array['public.driver_list', 'public.team_list'] loop
    if has_table_privilege('authenticated', t, 'insert,update') then
      raise exception '0004: authenticated may write the view %', t;
    end if;
    if not exists (
      select 1 from pg_class c
       where c.oid = t::regclass and c.relkind = 'v' and 'security_invoker=true' = any (c.reloptions)
    ) then
      raise exception '0004: % is not security_invoker', t;
    end if;
  end loop;
  foreach t in array array['public.teams', 'public.drivers'] loop
    foreach r in array array['id', 'organization_id', 'created_at', 'updated_at'] loop
      if has_column_privilege('authenticated', t, r, 'update') then
        raise exception '0004: authenticated may update %.%', t, r;
      end if;
    end loop;
    foreach r in array array['id', 'created_at', 'updated_at', 'archived_at'] loop
      if has_column_privilege('authenticated', t, r, 'insert') then
        raise exception '0004: authenticated may insert %.%', t, r;
      end if;
    end loop;
  end loop;
  if has_column_privilege('authenticated', 'public.drivers', 'user_id', 'insert')
     or has_column_privilege('authenticated', 'public.drivers', 'user_id', 'update') then
    raise exception '0004: authenticated may write drivers.user_id';
  end if;
end $$;

commit;
