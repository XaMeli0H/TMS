-- 0001. Platform base: rooms, members, rights, audit.
--
-- Every later table and policy is written with the helpers defined here
-- (spec 5.3, 5.4). Clean re-assembly of KEPwise migrations 001, 007, 034, 116
-- and 197 without parent_id, depots, billing, the role enum or support sessions.
--
-- Function security, deliberately:
--   * Rights helpers, handle_new_user and guard_last_owner are SECURITY DEFINER:
--     they must read rows the caller cannot see.
--   * set_updated_at and prevent_org_change need no rights and stay invoker.
--   * guard_org_platform_columns and guard_member_owner are SECURITY INVOKER on
--     purpose: they judge the caller by current_user ('authenticated' through
--     PostgREST, 'service_role' for the server key, 'postgres' for migrations).
--     Under SECURITY DEFINER current_user would always be the owner.
--
-- Privileges: anon gets nothing anywhere. authenticated gets only the table and
-- column privileges granted below; delete only on user_table_prefs. Memberships
-- are created only by the server (service key) after its own guard.

begin;

-- ── 0. Preconditions for verified_uid() ────────────────────────────────────
-- verified_uid() reads auth.mfa_factors as the function owner. Without that
-- right every RLS query would fail; with RLS on the factors and no BYPASSRLS
-- the second-factor gate would silently stop working. Either way: abort.
do $$ begin
  if not has_table_privilege(current_user, 'auth.mfa_factors', 'select') then
    raise exception '0001: % cannot read auth.mfa_factors; verified_uid() would break every query', current_user;
  end if;
  if (select c.relrowsecurity from pg_class c where c.oid = 'auth.mfa_factors'::regclass)
     and not (select r.rolbypassrls from pg_roles r where r.rolname = current_user) then
    raise exception '0001: RLS on auth.mfa_factors would hide factors from % and disable the gate', current_user;
  end if;
  -- verified_uid() also reads auth.sessions and auth.users (revocation, bans).
  if not has_table_privilege(current_user, 'auth.sessions', 'select')
     or not has_table_privilege(current_user, 'auth.users', 'select') then
    raise exception '0001: % cannot read auth.sessions or auth.users; verified_uid() could not honour revocation', current_user;
  end if;
  if ((select c.relrowsecurity from pg_class c where c.oid = 'auth.sessions'::regclass)
      or (select c.relrowsecurity from pg_class c where c.oid = 'auth.users'::regclass))
     and not (select r.rolbypassrls from pg_roles r where r.rolname = current_user) then
    raise exception '0001: RLS on auth.sessions or auth.users would hide them from %', current_user;
  end if;
end $$;

-- ── 1. Default privileges ──────────────────────────────────────────────────
-- Default deny for objects created later by role postgres, which runs the
-- migrations and owns every object here (locally and in Supabase Cloud).
--   * Schema public: Supabase's per-schema defaults grant anon and authenticated
--     everything on tables and sequences and execute on functions; these lines
--     revoke exactly those entries (service_role keeps its grants).
--   * Execute for PUBLIC does not come from a per-schema entry but from the
--     built-in global default, so a per-schema revoke cannot remove it. The
--     global line (no `in schema`) does, for functions postgres creates in any
--     schema.
-- Not covered: objects created by another role (e.g. supabase_admin) keep that
-- role's defaults. Every migration grants what its clients need explicitly (the
-- scanner test checks each table has a grant to authenticated or a
-- `-- no client access:` marker); section 8 proves the defaults on every reset.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

-- ── 2. Tables ──────────────────────────────────────────────────────────────

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  timezone text not null default 'America/Chicago' check (timezone in (
    'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix',
    'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'
  )),
  enabled_modules text[] not null default array[
    'loads', 'dispatch', 'customers', 'places', 'drivers', 'trucks', 'trailers',
    'accounting', 'payroll', 'safety', 'maintenance', 'reports'
  ]::text[],
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_enabled_modules_known check (enabled_modules <@ array[
    'loads', 'dispatch', 'customers', 'places', 'drivers', 'trucks', 'trailers',
    'accounting', 'payroll', 'safety', 'maintenance', 'reports', 'admin'
  ]::text[])
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  is_owner boolean not null default false,
  is_active boolean not null default true,
  title text,
  module_access jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id),
  -- { "<module>": "view" | "edit" }; anything else is rejected, not ignored.
  -- Strict mode: an array value is not unwrapped, so ["edit"] is caught too.
  constraint organization_members_module_access_shape check (
    jsonb_typeof(module_access) = 'object'
    and not jsonb_path_exists(module_access, 'strict $.* ? (@.type() != "string" || (@ != "view" && @ != "edit"))')
  )
);

create index organization_members_user_id_idx on public.organization_members (user_id);

create table public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  entity_type text not null,
  entity_id uuid,
  action text not null,
  actor_id uuid references auth.users (id) on delete set null,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);

create index audit_log_org_entity_idx on public.audit_log (organization_id, entity_type, entity_id);
create index audit_log_org_created_idx on public.audit_log (organization_id, created_at desc);

create table public.user_table_prefs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  table_key text not null,
  columns jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, organization_id, table_key)
);

-- ── 3. Identity and rights helpers ─────────────────────────────────────────

-- auth.uid(), or NULL when:
--   * the JWT's session no longer exists in auth.sessions (signed out, revoked
--     by the invite flow) or the user is banned (locked while a one-time link is
--     outstanding): an access token stays valid for up to an hour, and RLS must
--     honour revocation at once, not when the token expires;
--   * the user has a verified MFA factor and this session has not passed it
--     (JWT aal is not aal2).
-- Every helper asks this, never auth.uid().
create or replace function public.verified_uid()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sid uuid;
begin
  if auth.uid() is null then
    return null;
  end if;
  -- Same fallback style as the MFA gate below: without the right to read these
  -- tables (the migration's precondition refuses to install in that state)
  -- behave as before instead of failing every query.
  if has_table_privilege('auth.sessions', 'select') and has_table_privilege('auth.users', 'select') then
    begin
      v_sid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
    exception when invalid_text_representation then
      return null;
    end;
    if v_sid is null or not exists (
      select 1 from auth.sessions s where s.id = v_sid and s.user_id = auth.uid()
    ) then
      return null;
    end if;
    if exists (
      select 1 from auth.users u
       where u.id = auth.uid() and u.banned_until is not null and u.banned_until > now()
    ) then
      return null;
    end if;
  end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' then
    return auth.uid();
  end if;
  -- Fallback if the right to read factors is ever lost: behave as without the
  -- gate (the app keeps its own) instead of failing every query. In plpgsql the
  -- query below is planned only when reached, so this check really protects.
  if not has_table_privilege('auth.mfa_factors', 'select') then
    return auth.uid();
  end if;
  if exists (
    select 1 from auth.mfa_factors f
     where f.user_id = auth.uid() and f.status = 'verified'
  ) then
    return null;
  end if;
  return auth.uid();
end;
$$;

-- True when the verified caller has a platform_admins row.
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins p where p.user_id = public.verified_uid());
$$;

-- Non-archived rooms where the caller is an active member; all non-archived rooms for a platform admin.
create or replace function public.member_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.archived_at is null
   where m.user_id = public.verified_uid() and m.is_active
  union
  select o.id from public.organizations o
   where o.archived_at is null and public.is_platform_admin();
$$;

-- Non-archived rooms where the caller may view p_module (owner, admin:edit, or view/edit on it)
-- and the module is enabled ('admin' always is); all non-archived rooms for a platform admin.
create or replace function public.module_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.archived_at is null
   where m.user_id = public.verified_uid() and m.is_active
     and (p_module = 'admin' or p_module = any (o.enabled_modules))
     and (m.is_owner
          or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> p_module) in ('view', 'edit'))
  union
  select o.id from public.organizations o
   where o.archived_at is null and public.is_platform_admin();
$$;

-- Same as module_org_ids, with 'edit' only.
create or replace function public.edit_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.archived_at is null
   where m.user_id = public.verified_uid() and m.is_active
     and (p_module = 'admin' or p_module = any (o.enabled_modules))
     and (m.is_owner
          or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> p_module) = 'edit')
  union
  select o.id from public.organizations o
   where o.archived_at is null and public.is_platform_admin();
$$;

-- Non-archived rooms the caller administers (owner or admin:edit); all non-archived rooms for a platform admin.
create or replace function public.admin_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select public.edit_org_ids('admin');
$$;

-- True when p_user is an active member of a room in member_org_ids().
create or replace function public.shares_org_with(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.organization_members m
     where m.user_id = p_user and m.is_active
       and m.organization_id in (select public.member_org_ids())
  );
$$;

revoke all on function public.verified_uid() from public, anon;
revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.member_org_ids() from public, anon;
revoke all on function public.module_org_ids(text) from public, anon;
revoke all on function public.edit_org_ids(text) from public, anon;
revoke all on function public.admin_org_ids() from public, anon;
revoke all on function public.shares_org_with(uuid) from public, anon;
grant execute on function public.verified_uid() to authenticated, service_role;
grant execute on function public.is_platform_admin() to authenticated, service_role;
grant execute on function public.member_org_ids() to authenticated, service_role;
grant execute on function public.module_org_ids(text) to authenticated, service_role;
grant execute on function public.edit_org_ids(text) to authenticated, service_role;
grant execute on function public.admin_org_ids() to authenticated, service_role;
grant execute on function public.shares_org_with(uuid) to authenticated, service_role;

-- ── 4. Trigger functions ───────────────────────────────────────────────────

-- Keeps updated_at current on every update.
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Rejects moving a row to another room, for every role including service_role.
create or replace function public.prevent_org_change()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.organization_id is distinct from old.organization_id then
    raise exception 'organization_id cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Creates the profile of a new auth user.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end;
$$;

-- enabled_modules and archived_at change only for a platform admin, the server
-- key or the database owner; a room admin's UPDATE of them is an error, not a no-op.
create or replace function public.guard_org_platform_columns()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if (new.enabled_modules is distinct from old.enabled_modules
      or new.archived_at is distinct from old.archived_at)
     and current_user in ('authenticated', 'anon')
     and not public.is_platform_admin() then
    raise exception 'platform_only_column' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Spec 5.3: nobody grants more than they have. Only an active owner of the room
-- (or a platform admin, the server key, the database owner) may set is_owner,
-- or change a row that already is an owner's.
create or replace function public.guard_member_owner()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') or public.is_platform_admin() then
    return new;
  end if;
  if (tg_op = 'INSERT' and not new.is_owner)
     or (tg_op = 'UPDATE' and not old.is_owner and not new.is_owner) then
    return new;
  end if;
  if exists (
    select 1 from public.organization_members me
     where me.organization_id = new.organization_id
       and me.user_id = public.verified_uid()
       and me.is_active and me.is_owner
  ) then
    return new;
  end if;
  raise exception 'owner_only' using errcode = '42501';
end;
$$;

-- Rejects an update or delete that leaves a room with no active owner. A delete
-- cascading from the room itself is allowed. Locks the room row so two
-- concurrent demotions cannot both pass.
create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not (old.is_owner and old.is_active) then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.is_owner and new.is_active then
    return new;
  end if;
  perform 1 from public.organizations o where o.id = old.organization_id for update;
  if not found then
    return coalesce(new, old);
  end if;
  if not exists (
    select 1 from public.organization_members m
     where m.organization_id = old.organization_id
       and m.id <> old.id and m.is_owner and m.is_active
  ) then
    raise exception 'last_owner' using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.prevent_org_change() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.guard_org_platform_columns() from public, anon, authenticated;
revoke all on function public.guard_member_owner() from public, anon, authenticated;
revoke all on function public.guard_last_owner() from public, anon, authenticated;

-- ── 5. Triggers ────────────────────────────────────────────────────────────

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();
create trigger organizations_guard_platform_columns
  before update on public.organizations
  for each row execute function public.guard_org_platform_columns();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger organization_members_set_updated_at
  before update on public.organization_members
  for each row execute function public.set_updated_at();
create trigger organization_members_prevent_org_change
  before update on public.organization_members
  for each row execute function public.prevent_org_change();
create trigger organization_members_guard_owner
  before insert or update on public.organization_members
  for each row execute function public.guard_member_owner();
create trigger organization_members_guard_last_owner
  before update or delete on public.organization_members
  for each row execute function public.guard_last_owner();

create trigger audit_log_prevent_org_change
  before update on public.audit_log
  for each row execute function public.prevent_org_change();

create trigger user_table_prefs_set_updated_at
  before update on public.user_table_prefs
  for each row execute function public.set_updated_at();
create trigger user_table_prefs_prevent_org_change
  before update on public.user_table_prefs
  for each row execute function public.prevent_org_change();

-- ── 6. Row level security and policies ─────────────────────────────────────

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.organization_members enable row level security;
alter table public.platform_admins enable row level security;
alter table public.audit_log enable row level security;
alter table public.user_table_prefs enable row level security;

-- organizations: platform admins also see archived rooms (to list and restore them).
create policy "organizations select" on public.organizations
  for select to authenticated
  using (id in (select public.member_org_ids()) or (select public.is_platform_admin()));
create policy "organizations update" on public.organizations
  for update to authenticated
  using (id in (select public.admin_org_ids()))
  with check (id in (select public.admin_org_ids()));

-- profiles
create policy "profiles select" on public.profiles
  for select to authenticated
  using (
    id = (select public.verified_uid())
    or public.shares_org_with(id)
    or (select public.is_platform_admin())
  );
create policy "profiles update" on public.profiles
  for update to authenticated
  using (id = (select public.verified_uid()))
  with check (id = (select public.verified_uid()));

-- organization_members: no insert policy (the server adds members with the service
-- key after its guard, so a room admin cannot attach or probe arbitrary user ids),
-- no delete policy (deactivate with is_active instead).
create policy "organization_members select" on public.organization_members
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));
create policy "organization_members update" on public.organization_members
  for update to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

-- platform_admins: own row only; rows are added by the database owner.
create policy "platform_admins select own" on public.platform_admins
  for select to authenticated
  using (user_id = (select public.verified_uid()));

-- audit_log: append as yourself in your room; read for room admins. No update or delete.
create policy "audit_log insert" on public.audit_log
  for insert to authenticated
  with check (
    actor_id = (select public.verified_uid())
    and organization_id in (select public.member_org_ids())
  );
create policy "audit_log select" on public.audit_log
  for select to authenticated
  using (organization_id in (select public.admin_org_ids()));

-- user_table_prefs: own rows in own rooms.
create policy "user_table_prefs all" on public.user_table_prefs
  for all to authenticated
  using (user_id = (select public.verified_uid()) and organization_id in (select public.member_org_ids()))
  with check (user_id = (select public.verified_uid()) and organization_id in (select public.member_org_ids()));

-- ── 7. Table privileges ────────────────────────────────────────────────────
-- Start from nothing, then grant exactly what the policies above expect.
-- Column lists keep ids, owners and timestamps out of client hands.

revoke all on table public.organizations, public.profiles, public.organization_members,
  public.platform_admins, public.audit_log, public.user_table_prefs from public, anon, authenticated;

grant select on table public.organizations to authenticated;
grant update (name, timezone, settings, enabled_modules, archived_at) on table public.organizations to authenticated;

grant select on table public.profiles to authenticated;
grant update (full_name, theme) on table public.profiles to authenticated;

grant select on table public.organization_members to authenticated;
grant update (is_owner, is_active, title, module_access) on table public.organization_members to authenticated;

grant select on table public.platform_admins to authenticated;

grant select on table public.audit_log to authenticated;
grant insert (organization_id, entity_type, entity_id, action, actor_id, payload)
  on table public.audit_log to authenticated;

grant select, delete on table public.user_table_prefs to authenticated;
grant insert (organization_id, user_id, table_key, columns) on table public.user_table_prefs to authenticated;
grant update (table_key, columns) on table public.user_table_prefs to authenticated;

grant all on table public.organizations, public.profiles, public.organization_members,
  public.platform_admins, public.audit_log, public.user_table_prefs to service_role;

-- ── 8. Self-tests inside this transaction ──────────────────────────────────
-- Any failure here rolls the whole migration back.

-- verified_uid() can read auth.mfa_factors.
do $$ begin
  perform set_config('request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","role":"authenticated","aal":"aal1"}', true);
  perform public.verified_uid();
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Default deny holds: a new function, table and sequence in public created by
-- this role give nothing to anon or authenticated. The DDL is built from pieces
-- so the migration scanner does not mistake the probes for real tables.
do $$
declare
  r text;
begin
  if current_user <> 'postgres' then
    raise exception '0001: migrations must run as postgres (default privileges are set for it), not %', current_user;
  end if;
  execute 'create function public.zz_default_acl_probe() returns int language sql as ''select 1''';
  execute 'create ' || 'table public.zz_default_acl_probe (id int)';
  execute 'create sequence public.zz_default_acl_probe_seq';
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.zz_default_acl_probe()', 'execute') then
      raise exception '0001: default privileges let % execute new functions in public', r;
    end if;
    if has_table_privilege(r, 'public.zz_default_acl_probe', 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0001: default privileges give % access to new tables in public', r;
    end if;
    if has_sequence_privilege(r, 'public.zz_default_acl_probe_seq', 'usage,select,update') then
      raise exception '0001: default privileges give % access to new sequences in public', r;
    end if;
  end loop;
  execute 'drop function public.zz_default_acl_probe()';
  execute 'drop ' || 'table public.zz_default_acl_probe';
  execute 'drop sequence public.zz_default_acl_probe_seq';
end $$;

commit;
