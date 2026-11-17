-- 0029. Follow-ups of the owner's decisions and of the invitations review
-- (2026-11-17). Applied on top of 0001–0028 on a database that already holds
-- data; no earlier migration is edited. Every function changed here is a copy
-- of its body in force (0027, 0026) plus the lines marked "0029".
--
--   A. Assignment blocks, widened (decision 11 of 0027): sync_load_assignment
--      also refuses a truck that is inactive (unit_inactive) and a trailer that
--      is out of service (unit_out_of_service). As before: only a unit newly
--      put on a load is judged, the column is in DETAIL, the service role is
--      not judged, and a load that already carries such a unit stays readable
--      and moves on to the end (advance_load does not read the unit's status).
--      Pure side: src/lib/loads/assign-rules.ts BLOCKING_UNIT_STATUSES;
--      scripts/qa-loads-parity.ts compares every status of each kind.
--
--   B. The last REAL owner: guard_last_owner (organization_members) counts
--      active owner members only; a pending owner invitation
--      (room_invitations) no longer keeps a room's last owner removable. It
--      was counted (0026) so that the rule could not tell a new address from
--      an existing account; now no pending row counts for a member's change,
--      whatever its kind, so it still cannot. room_invitation_update keeps
--      0026's count (room_live_owner_count) for a change of a pending owner
--      row itself: a room whose only owner is still invited (a new room) keeps
--      that invitation. The accepted-meanwhile path of room_invitation_update
--      goes through this trigger and so follows the new rule.
--
--   C. Invitations review:
--      3a. room_invitation_touch (every link request of a pending row, of any
--          kind, before anything is known about it): a room admin gets at most
--          ROOM_LINK_DAILY_CAP (3) link requests a day per row, the invite
--          itself counted (room_invitation_create starts the count at 1); the
--          next one is refused with link_daily_cap. Counted only from what the
--          room itself did, so the answer is the same for a new address and an
--          existing account. A platform admin is never refused (still counted).
--      3b. room_invitation_create: an inviter who is not a platform admin
--          creates at most 50 invitations a day (any room), then
--          invite_daily_cap. src/lib/team/invitation-policy.ts
--          INVITE_DAILY_CAP_PER_ADMIN states the number for the screens.
--      4.  room_invitation_link: a row already accepted is not_found.
--      2.  platform_audit_log: what only platform admins may read about a
--          room (a takeover's detail); service key only.
--
-- Codes (P0001, the code as the message): unit_inactive, unit_out_of_service,
-- link_daily_cap, invite_daily_cap, and those of the copied functions.

begin;

do $$ begin
  if to_regprocedure('public.room_invitation_touch(uuid, uuid, uuid)') is null
     or to_regprocedure('public.sync_load_assignment()') is null then
    raise exception '0029: 0026 and 0027 must be applied first';
  end if;
end $$;

-- ── A. Units newly put on a load (copy of 0027's sync_load_assignment) ──────

create or replace function public.sync_load_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_archived timestamptz;
  v_first date;
  v_second date;
  v_today date;
begin
  if pg_catalog.current_setting('role', true) = 'authenticated' then
    v_today := public.room_today(new.organization_id);
    -- Lock order 2: driver, truck, trailer. An unknown id is left to the composite foreign key (23503).
    if new.driver_id is not null and (tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id) then
      select d.status, d.archived_at, d.cdl_expires_on, d.medical_card_expires_on into v_status, v_archived, v_first, v_second
        from public.drivers d where d.organization_id = new.organization_id and d.id = new.driver_id for share;
      if found then
        if v_status = 'terminated' or v_archived is not null then
          raise exception 'driver_inactive' using detail = 'driver_id';
        end if;
        if v_status <> 'active' then
          raise exception 'driver_not_active' using detail = 'driver_id';
        end if;
        if v_first < v_today then
          raise exception 'driver_cdl_expired' using detail = 'driver_id';
        end if;
        if v_second < v_today then
          raise exception 'driver_medical_card_expired' using detail = 'driver_id';
        end if;
      end if;
    end if;
    if new.truck_id is not null and (tg_op = 'INSERT' or new.truck_id is distinct from old.truck_id) then
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on, t.status into v_archived, v_first, v_second, v_status
        from public.trucks t where t.organization_id = new.organization_id and t.id = new.truck_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'truck_id';
        end if;
        -- Decision 11 (2026-11-17): a truck out of service or for sale; 0029: inactive too.
        if v_status = 'out_of_service' then
          raise exception 'unit_out_of_service' using detail = 'truck_id';
        end if;
        if v_status = 'inactive' then
          raise exception 'unit_inactive' using detail = 'truck_id';
        end if;
        if v_status = 'for_sale' then
          raise exception 'unit_for_sale' using detail = 'truck_id';
        end if;
        if v_first < v_today then
          raise exception 'unit_inspection_expired' using detail = 'truck_id';
        end if;
        if v_second < v_today then
          raise exception 'unit_registration_expired' using detail = 'truck_id';
        end if;
      end if;
    end if;
    if new.trailer_id is not null and (tg_op = 'INSERT' or new.trailer_id is distinct from old.trailer_id) then
      select t.archived_at, t.annual_inspection_expires_on, t.registration_expires_on, t.status into v_archived, v_first, v_second, v_status
        from public.trailers t where t.organization_id = new.organization_id and t.id = new.trailer_id for share;
      if found then
        if v_archived is not null then
          raise exception 'asset_archived' using detail = 'trailer_id';
        end if;
        -- Decision 11 (2026-11-17): a trailer inactive or for sale; 0029: out of service too.
        if v_status = 'out_of_service' then
          raise exception 'unit_out_of_service' using detail = 'trailer_id';
        end if;
        if v_status = 'inactive' then
          raise exception 'unit_inactive' using detail = 'trailer_id';
        end if;
        if v_status = 'for_sale' then
          raise exception 'unit_for_sale' using detail = 'trailer_id';
        end if;
        if v_first < v_today then
          raise exception 'unit_inspection_expired' using detail = 'trailer_id';
        end if;
        if v_second < v_today then
          raise exception 'unit_registration_expired' using detail = 'trailer_id';
        end if;
      end if;
    end if;
  end if;
  -- Booked ↔ assigned follows the crew (spec 5.6); later statuses keep loads_crew_required.
  if tg_op = 'INSERT' or new.driver_id is distinct from old.driver_id or new.truck_id is distinct from old.truck_id then
    if new.status = 'booked' and new.driver_id is not null and new.truck_id is not null then
      new.status := 'assigned';
    elsif new.status = 'assigned' and (new.driver_id is null or new.truck_id is null) then
      new.status := 'booked';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.sync_load_assignment() from public, anon, authenticated;

-- ── B. The last real owner (0026's guard_last_owner, members only) ─────────

-- 0001's rule as 0026 left it (the room row is locked FOR NO KEY UPDATE first, a delete cascading
-- from the room passes), counting only active owner members other than this one: a pending owner
-- invitation of either kind is not an owner yet (0029).
create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not (old.is_owner and old.is_active) then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.is_owner and new.is_active then
    return new;
  end if;
  perform 1 from public.organizations o where o.id = old.organization_id for no key update;
  if not found then
    return coalesce(new, old);
  end if;
  if not exists (select 1 from public.organization_members m
                  where m.organization_id = old.organization_id and m.is_owner and m.is_active and m.id <> old.id) then
    raise exception 'last_owner' using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.guard_last_owner() from public, anon, authenticated;

-- ── C3. Link requests and invitations a day ──────────────────────────────

-- The room's link requests for the row in the current one-day window (3a): the invite itself is the first.
alter table public.room_invitations
  add column link_request_count integer not null default 1 check (link_request_count >= 0),
  add column link_request_window_start timestamptz not null default now();

-- The per-inviter count of 3b.
create index room_invitations_created_by_idx on public.room_invitations (created_by, created_at) where created_by is not null;

-- Copy of 0026's room_invitation_touch; the daily cap of a room admin's requests added (3a).
create or replace function public.room_invitation_touch(p_org uuid, p_id uuid, p_by uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.room_invitations%rowtype;
  v_fresh boolean;
begin
  select * into i from public.room_invitations x
   where x.id = p_id and x.organization_id = p_org and x.status <> 'accepted' and x.is_active
   for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  v_fresh := clock_timestamp() - i.link_request_window_start > interval '1 day';
  -- 0029: three requests a day per row for anyone but a platform admin (ROOM_LINK_DAILY_CAP).
  if not v_fresh and i.link_request_count >= 3
     and not exists (select 1 from public.platform_admins pa where pa.user_id = p_by) then
    raise exception 'link_daily_cap' using errcode = 'P0001';
  end if;
  update public.room_invitations x
     set link_requested_at = clock_timestamp(),
         updated_by = coalesce(p_by, x.updated_by),
         link_request_count = case when v_fresh then 1 else x.link_request_count + 1 end,
         link_request_window_start = case when v_fresh then clock_timestamp() else x.link_request_window_start end
   where x.id = i.id;
end;
$$;

-- Copy of 0026's room_invitation_create; the inviter's daily cap added (3b).
create or replace function public.room_invitation_create(
  p_org uuid, p_email text, p_user_id uuid, p_by uuid, p_full_name text, p_title text,
  p_is_owner boolean, p_module_access jsonb, p_inviter_name text
)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
begin
  if p_org is null or length(v_email) not between 3 and 254 or p_full_name is null or p_is_owner is null or p_module_access is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_org and o.archived_at is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- The inviter: a platform admin, or an active owner or admin:edit member of the room (the server's guard, again).
  if not exists (select 1 from public.platform_admins pa where pa.user_id = p_by)
     and not exists (select 1 from public.organization_members m where m.organization_id = p_org and m.user_id = p_by and m.is_active
                       and (m.is_owner or (m.module_access ->> 'admin') = 'edit')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_is_owner
     and not exists (select 1 from public.platform_admins pa where pa.user_id = p_by)
     and not exists (select 1 from public.organization_members m where m.organization_id = p_org and m.user_id = p_by and m.is_active and m.is_owner) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  -- 0029: 50 invitations a day per inviter (any room), platform admins exempt (INVITE_DAILY_CAP_PER_ADMIN).
  if not exists (select 1 from public.platform_admins pa where pa.user_id = p_by) then
    perform pg_advisory_xact_lock(hashtextextended('room-invitation-inviter:' || p_by::text, 0));
    if (select count(*) from public.room_invitations x
         where x.created_by = p_by and x.created_at > clock_timestamp() - interval '1 day') >= 50 then
      raise exception 'invite_daily_cap' using errcode = 'P0001';
    end if;
  end if;
  if p_user_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('room-invitation:' || p_user_id::text, 0));
    perform 1 from auth.users u where u.id = p_user_id for share;
    -- Bound only to the account whose address this is, and not twice in one room.
    if not exists (select 1 from auth.users u where u.id = p_user_id and lower(u.email) = v_email)
       or exists (select 1 from public.room_invitations x where x.organization_id = p_org and x.user_id = p_user_id) then
      p_user_id := null;
    end if;
  end if;
  if exists (select 1 from public.organization_members m join auth.users u on u.id = m.user_id
              where m.organization_id = p_org and lower(u.email) = v_email) then
    raise exception 'already_member' using errcode = '23505';
  end if;
  if exists (select 1 from public.room_invitations x where x.organization_id = p_org and x.email = v_email) then
    raise exception 'already_member' using errcode = '23505';
  end if;
  begin
    -- Bound at once only when the caller names the account (it then already exists); the server binds later.
    insert into public.room_invitations (organization_id, email, user_id, kind, full_name, title, is_owner, module_access, inviter_name, created_by)
    values (p_org, v_email, p_user_id, case when p_user_id is not null then 'existing' end, btrim(p_full_name), p_title, p_is_owner, p_module_access, left(coalesce(p_inviter_name, ''), 120), p_by)
    returning id into v_id;
  exception when unique_violation then
    -- Only a concurrent invite of the same address can get here (the account was unbound above).
    raise exception 'already_member' using errcode = '23505';
  end;
  return v_id;
end;
$$;

-- ── C4. room_invitation_link: an accepted row is not_found (copy of 0026's) ──

create or replace function public.room_invitation_link(p_org uuid, p_id uuid, p_link_hash text, p_max_age_s integer, p_open_cap integer, p_daily_cap integer)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.room_invitations%rowtype;
  v_email text;
  v_user uuid;
  v_verdict text;
  v_fresh boolean;
begin
  if p_org is null or p_id is null or p_link_hash is null or p_link_hash !~ '^[0-9a-f]{64}$'
     or coalesce(p_max_age_s, 0) <= 0 or coalesce(p_open_cap, 0) < 1 or coalesce(p_daily_cap, 0) < 1 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select x.user_id, x.email into v_user, v_email from public.room_invitations x where x.id = p_id and x.organization_id = p_org;
  if v_email is null then
    return 'not_found';
  end if;
  if v_user is null then
    select u.id into v_user from auth.users u
     where lower(u.email) = v_email and not u.is_sso_user and u.deleted_at is null
     order by u.created_at, u.id limit 1;
  end if;
  if v_user is not null then
    perform pg_advisory_xact_lock(hashtextextended('room-invitation:' || v_user::text, 0));
    perform 1 from auth.users u where u.id = v_user for share;
  end if;
  select * into i from public.room_invitations x where x.id = p_id and x.organization_id = p_org for update;
  if not found then
    return 'not_found';
  end if;
  -- 0029: an accepted row is a membership now; it gets no link (defence in depth: the server reads pending rows only).
  if i.status = 'accepted' then
    return 'not_found';
  end if;
  if not i.is_active then
    return 'inactive';
  end if;
  -- A new account's row while its first invite is unfinished: its link is the claim's (invite_issue). Once
  -- the account has set its password (the row was skipped at enrolment: the room was archived or the row
  -- inactive then), it is an existing account like any other and gets an invitation link (review round 3, M2).
  if i.kind = 'new' and exists (select 1 from public.invite_claims c where c.user_id = i.user_id and c.enrolled_at is null) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_user is null or (i.user_id is not null and i.user_id <> v_user) then
    return 'suppressed';
  end if;
  if i.user_id is null and exists (select 1 from public.room_invitations x where x.organization_id = p_org and x.user_id = v_user) then
    return 'suppressed';
  end if;
  if i.status = 'declined' and clock_timestamp() - i.decided_at < interval '30 days' then
    return 'suppressed';
  end if;
  v_verdict := public.room_invitation_delivery(v_user, i.email, p_org);
  if v_verdict <> 'deliver' then
    return 'suppressed';
  end if;
  v_fresh := i.send_window_start is null or clock_timestamp() - i.send_window_start > interval '1 day';
  if not v_fresh and i.send_count >= p_daily_cap then
    return 'suppressed';
  end if;
  -- The account's other open links, oldest first: expire the oldest until this one fits under the cap.
  update public.room_invitations x
     set link_hash = null, link_issued_at = null
   where x.id in (
     select o.id from public.room_invitations o
      where o.user_id = v_user and o.id <> i.id and o.status = 'pending' and o.is_active and o.link_hash is not null
        and clock_timestamp() - o.link_issued_at <= make_interval(secs => p_max_age_s)
      order by o.link_issued_at desc, o.id desc
      offset p_open_cap - 1);
  update public.room_invitations x
     set user_id = v_user,
         kind = 'existing',
         link_hash = p_link_hash,
         link_issued_at = clock_timestamp(),
         status = 'pending',
         decided_at = null,
         send_count = case when v_fresh then 1 else x.send_count + 1 end,
         send_window_start = case when v_fresh then clock_timestamp() else x.send_window_start end
   where x.id = i.id;
  return 'issued';
end;
$$;

revoke all on function public.room_invitation_touch(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text) from public, anon, authenticated;
revoke all on function public.room_invitation_link(uuid, uuid, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.room_invitation_touch(uuid, uuid, uuid) to service_role;
grant execute on function public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text) to service_role;
grant execute on function public.room_invitation_link(uuid, uuid, text, integer, integer, integer) to service_role;

-- ── C2. What only platform admins may read about a room ──────────────────

-- no client access: the platform's own record of a room (a takeover's detail: credentials voided,
-- other rooms), which the room's admins must not read in audit_log; written and read with the
-- service key only (src/lib/platform/audit.ts recordPlatformOnlyAuditEvent). Never a link, a token or a password.
create table public.platform_audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  entity_type text not null check (length(entity_type) between 1 and 64),
  entity_id uuid,
  action text not null check (length(action) between 1 and 64),
  actor_id uuid references auth.users (id) on delete set null,
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 32768),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index platform_audit_log_org_created_idx on public.platform_audit_log (organization_id, created_at desc);

create trigger platform_audit_log_set_updated_at
  before update on public.platform_audit_log
  for each row execute function public.set_updated_at();
create trigger platform_audit_log_prevent_org_change
  before update on public.platform_audit_log
  for each row execute function public.prevent_org_change();

alter table public.platform_audit_log enable row level security;

-- Deny-all for signed-in users, platform admins included: the service key writes and reads it.
create policy "platform_audit_log no client access" on public.platform_audit_log
  as restrictive for all to authenticated
  using (false) with check (false);

revoke all on table public.platform_audit_log from public, anon, authenticated;
grant select, insert on table public.platform_audit_log to service_role;

-- ── Self-test ─────────────────────────────────────────────────────────────

do $$
declare
  f text;
  r text;
begin
  foreach f in array array[
    'public.sync_load_assignment()', 'public.guard_last_owner()',
    'public.room_invitation_touch(uuid, uuid, uuid)',
    'public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text)',
    'public.room_invitation_link(uuid, uuid, text, integer, integer, integer)'] loop
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0029: % must be security definer with search_path = ''''', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0029: a client may execute %', f;
    end if;
  end loop;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.platform_audit_log', 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0029: % has a privilege on platform_audit_log', r;
    end if;
  end loop;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.platform_audit_log'::regclass) then
    raise exception '0029: RLS is off on platform_audit_log';
  end if;
end $$;

commit;
