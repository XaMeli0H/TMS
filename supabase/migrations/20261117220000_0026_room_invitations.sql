-- 0026. Room invitations: an account that already exists joins another room
-- only when it accepts, and nothing about it changes on the way (owner's
-- decision of 2026-11-17; docs/deployment.md, sections 2, 3b and 9).
--
-- Before this migration a room admin who typed the address of an account in
-- ANOTHER room got a refusal that said so, which let any room admin probe
-- which addresses belong to other companies; the only way in was the platform
-- admin's takeover (0001c, invite_issue: password reset, sessions ended,
-- account locked). Now the inviting admin sees one outcome for every address
-- that is not already on the team, and the server decides behind it:
--
--   * no account at the address: today's flow (0001c), unchanged;
--   * an existing account: a row HERE, in room_invitations, and an email with
--     a one-time acceptance link. The row grants nothing: it is not a
--     membership, so no RLS helper, view or lookup that reads
--     organization_members (member_org_ids, module_org_ids, edit_org_ids,
--     invite_account_state, team_auth_directory, the session loader, …) ever
--     sees it. Following the link needs a session of THAT account; Join
--     (room_invitation_accept) writes the membership, with the rights granted
--     at invite time, and an audit row in the room; Decline marks the row
--     declined. Neither touches the account's password, sessions, profile or
--     other memberships.
--
-- Why a table of its own and not a pending flag on organization_members: the
-- membership table is read by every RLS helper and by the session; a pending
-- flag there would have to be excluded in each of them, now and in every
-- later migration. A separate table with no client access cannot leak by
-- omission. The team screen merges both sources into one list (the invitation
-- row's id becomes the membership's id on Join, so the row keeps its id and
-- place), and the team actions accept either id.
--
-- What the room's admins may learn: nothing that differs from a new account's
-- invite. The row shows as Invited with the name the inviter typed (never the
-- account's own profile name) and no last sign-in; a decline is not shown (a
-- new invitee cannot decline, so a "Declined" row would reveal that the
-- account existed): the row stays Invited, as an unused link does. An
-- un-accepted owner invitation counts as a live owner for the last-owner rule
-- (guard_last_owner is replaced below), as an un-enrolled owner member does.
--
-- When nothing is sent (the server still answers the inviter exactly as if it
-- had been): the account is a platform administrator's; it is banned (other
-- than by its own unfinished first invite, which it can still finish); the
-- address is no longer the account's Auth email; the account already has
-- p_open_cap open invitations (across all rooms); this invitation was issued
-- p_daily_cap times in the last day; no account can be bound to the address.
--
-- Links: 32 random bytes, only the sha256 stored, valid for the invite
-- lifetime (src/lib/team/link-timing.ts, LINK_MAX_AGE_S, passed in), used once
-- (Join or Decline spends it; the hash stays so a second use is answered
-- "already used", and a new link replaces it). Never returned by any function
-- here. Lock order everywhere: the per-account advisory lock, the auth.users
-- row, then the invitation, then the membership. Everything is for the
-- service key only; anon and authenticated get nothing on the table or the
-- functions.

begin;

do $$ begin
  if to_regclass('public.invite_claims') is null or to_regprocedure('public.guard_last_owner()') is null then
    raise exception '0026: 0001 and 0001c must be applied first';
  end if;
  if (select c.relrowsecurity from pg_class c where c.oid = 'auth.users'::regclass)
     and not (select r.rolbypassrls from pg_roles r where r.rolname = current_user) then
    raise exception '0026: RLS on auth.users would hide users from %', current_user;
  end if;
end $$;

-- ── room_invitations ──────────────────────────────────────────────────────

-- no client access: pending invitations of existing accounts and their link
-- hashes; service role only (src/lib/platform/invitation-core.ts).
create table public.room_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- The address the inviter typed, normalised.
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  -- The account at that address; null until the server binds one (after the inviter's answer).
  user_id uuid references auth.users (id) on delete cascade,
  -- 'new': an account the invite created; its link is the claim's (0001c) and
  -- the membership is written when its password is set (invite_enroll).
  -- 'existing': an account that already existed; its link is link_hash here
  -- and the membership is written at Join. Null until bound.
  kind text check (kind in ('new', 'existing')),
  -- When the room last asked for a link for this row (the invite, every "New
  -- invite link", whatever came of it): the last-owner rule counts an owner
  -- row only within a link's lifetime from here, a fact the room itself
  -- made, so the rule cannot tell one kind of row from another.
  link_requested_at timestamptz not null default now(),
  -- What the room shows until Join: the name the inviter typed.
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  title text check (title is null or length(title) between 1 and 80),
  is_owner boolean not null default false,
  is_active boolean not null default true,
  module_access jsonb not null default '{}'::jsonb,
  -- The inviter's name at invite time, for the acceptance page.
  inviter_name text not null default '' check (length(inviter_name) <= 120),
  created_by uuid references auth.users (id) on delete set null,
  -- sha256 (hex) of the current link token; spent once status leaves 'pending'.
  link_hash text unique check (link_hash ~ '^[0-9a-f]{64}$'),
  link_issued_at timestamptz,
  -- Links issued in the current one-day window (p_daily_cap).
  send_count integer not null default 0 check (send_count >= 0),
  send_window_start timestamptz,
  -- What became of the last email (platform admins only; a room admin is always told it went out).
  delivery_state text check (delivery_state in ('delivered', 'failed', 'suppressed')),
  delivery_at timestamptz,
  -- Why the last link request failed (an error code, platform admins only; null when it did not).
  delivery_error text check (delivery_error is null or delivery_error ~ '^[a-z_]{1,64}$'),
  -- Who last set the rights (Edit); null: the inviter. Join re-checks this person's right to grant them.
  updated_by uuid references auth.users (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, email),
  constraint room_invitations_module_access_shape check (
    jsonb_typeof(module_access) = 'object'
    and not jsonb_path_exists(module_access, 'strict $.* ? (@.type() != "string" || (@ != "view" && @ != "edit"))')
  ),
  constraint room_invitations_link check (link_hash is null or (user_id is not null and link_issued_at is not null and kind = 'existing')),
  constraint room_invitations_kind check ((kind is null) = (user_id is null)),
  constraint room_invitations_decided check ((status = 'pending') = (decided_at is null))
);

-- One invitation per account and room.
create unique index room_invitations_org_user_idx on public.room_invitations (organization_id, user_id) where user_id is not null;
create index room_invitations_user_idx on public.room_invitations (user_id) where user_id is not null;

-- The row's version moves only with what the room's admins set (as a
-- membership's does): a new link, a decline or a Join leaves it alone, so the
-- version a form carries never reveals a change the room did not make.
create trigger room_invitations_set_updated_at
  before update of full_name, title, is_owner, is_active, module_access on public.room_invitations
  for each row execute function public.set_updated_at();
create trigger room_invitations_prevent_org_change
  before update on public.room_invitations
  for each row execute function public.prevent_org_change();

alter table public.room_invitations enable row level security;

-- Deny-all for signed-in users: there is no permissive policy and no table
-- privilege; the policy states the decision for a table with organization_id.
create policy "room_invitations no client access" on public.room_invitations
  as restrictive for all to authenticated
  using (false) with check (false);

revoke all on table public.room_invitations from public, anon, authenticated;
grant select, insert, update, delete on table public.room_invitations to service_role;

-- The same delivery record for a new account's invite link (platform admins
-- only). invite_claims (0001c) is service-only already; only columns are added.
alter table public.invite_claims
  add column delivery_state text check (delivery_state in ('delivered', 'failed', 'suppressed')),
  add column delivery_at timestamptz;

-- ── the last-owner rule counts un-accepted owner invitations ───────────────

-- Whether an owner invitation can still become an owner, as far as the room
-- may know: active, not accepted, its account not a member, and the room
-- asked for a link for it within a link's lifetime (7 days,
-- src/lib/team/link-timing.ts LINK_MAX_AGE_S). Decided only on facts the room
-- made itself (never on a decline, a send held back, or the kind of account):
-- otherwise the rule would tell the room which addresses had accounts.
create or replace function public.room_invitation_counts_as_owner(i public.room_invitations)
returns boolean
language sql stable security definer set search_path = '' as $$
  select i.is_owner and i.is_active and i.status <> 'accepted'
     and clock_timestamp() - i.link_requested_at <= interval '7 days'
     and not exists (select 1 from public.organization_members x where x.organization_id = i.organization_id and x.user_id = i.user_id);
$$;

-- Live owners of p_org: active owner members, plus the owner invitations that
-- can still become owners (room_invitation_counts_as_owner). The exceptions
-- leave out the row being changed.
create or replace function public.room_live_owner_count(p_org uuid, p_except_member uuid, p_except_invitation uuid)
returns integer
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.organization_members m
           where m.organization_id = p_org and m.is_owner and m.is_active and m.id is distinct from p_except_member)::integer
       + (select count(*) from public.room_invitations i
           where i.organization_id = p_org and i.id is distinct from p_except_invitation
             and public.room_invitation_counts_as_owner(i))::integer;
$$;

-- 0001's rule, with the invitations counted (the rest is unchanged: the room
-- row is locked FOR NO KEY UPDATE first, a delete cascading from the room passes).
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
  if public.room_live_owner_count(old.organization_id, old.id, null) = 0 then
    raise exception 'last_owner' using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;

-- ── internal: may this account receive an invitation link now? ─────────────
-- 'deliver', or why not ('no_account', 'platform_admin', 'banned', 'address',
-- 'member'). The caller holds the account's advisory lock and its row lock;
-- the caps are applied by room_invitation_link. src/lib/team/invitation-policy.ts (invitationDelivery) states the
-- same rule for the tests.
create or replace function public.room_invitation_delivery(p_user_id uuid, p_email text, p_org uuid)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  u auth.users%rowtype;
begin
  select * into u from auth.users x where x.id = p_user_id;
  if not found or u.deleted_at is not null or u.is_sso_user then
    return 'no_account';
  end if;
  if exists (select 1 from public.platform_admins pa where pa.user_id = u.id) then
    return 'platform_admin';
  end if;
  -- Banned, unless by its own unfinished first invite (it can finish that and then accept).
  if u.banned_until is not null and u.banned_until > now()
     and not exists (select 1 from public.invite_claims c where c.user_id = u.id and c.enrolled_at is null) then
    return 'banned';
  end if;
  if lower(u.email) is distinct from p_email then
    return 'address';
  end if;
  if exists (select 1 from public.organization_members m where m.organization_id = p_org and m.user_id = u.id) then
    return 'member';
  end if;
  return 'deliver';
end;
$$;

-- ── create ────────────────────────────────────────────────────────────────
-- Records an invitation of p_email into p_org for account p_user_id (null when
-- none could be bound). The server decided the address is not a new account
-- and checked the inviter's rights and grant ceiling; checked again here: the
-- inviter is a platform admin or an active owner or admin:edit member (who
-- has every module, so no grant exceeds theirs), and only an owner or a
-- platform admin gives the owner flag (owner_only). already_member is decided
-- on the address AS TYPED and this room's own rows only: a member of the room
-- whose Auth email is that address, or this room's invitation of that
-- address. An account the room already invited under another address (its
-- email changed) is not named: the new row is recorded unbound and nothing is
-- sent to it. Raises already_member, owner_only, forbidden (not an inviter,
-- or the room is archived), invalid_input. Returns the invitation's id.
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

-- ── link ──────────────────────────────────────────────────────────────────
-- A new link for invitation p_id of p_org: 'issued' (the hash is stored and
-- the server emails the link), 'suppressed' (nothing stored or sent; the
-- invitation and any earlier link stay as they were; the server answers as
-- for 'issued'), 'inactive' (the row is deactivated: member_inactive, as for
-- a member), 'not_found'. Binds an unbound invitation to the account that now
-- holds its address. A declined invitation stays quiet for 30 days (the room
-- never learned of the decline, and its "New invite link" sends nothing);
-- after that a new link re-opens it. Caps: p_daily_cap links per invitation
-- per day (over it: nothing sent); p_open_cap open links per account across
-- all rooms, the oldest open one expiring to make room (so other rooms cannot
-- starve this one; one room holds at most one invitation per address anyway).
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

-- ── what the link's page may show ─────────────────────────────────────────
-- A plain read: the invitation behind a link hash, for the acceptance page.
-- state: 'open', 'used' (accepted or declined), 'void' (deactivated, or the
-- room archived), 'expired'. No row: not an invitation link.
create or replace function public.room_invitation_by_link(p_link_hash text, p_max_age_s integer)
returns table (invitation_id uuid, user_id uuid, room_name text, inviter_name text, state text)
language sql volatile security definer set search_path = '' as $$
  select i.id, i.user_id, o.name, i.inviter_name,
         case
           when i.status <> 'pending' then 'used'
           when not i.is_active or o.archived_at is not null then 'void'
           when clock_timestamp() - i.link_issued_at > make_interval(secs => p_max_age_s) then 'expired'
           else 'open'
         end
    from public.room_invitations i
    join public.organizations o on o.id = i.organization_id
   where p_link_hash ~ '^[0-9a-f]{64}$' and i.link_hash = p_link_hash;
$$;

-- ── Join and Decline ──────────────────────────────────────────────────────
-- The person behind a session (p_user_id, from the server's verified session)
-- answers the invitation of a link. Lock order: the account's advisory lock,
-- its auth.users row (share: nothing on it changes), the invitation, the
-- membership.

-- Join: 'joined' (with the room and the membership id), 'wrong_account',
-- 'invalid' (unknown, used, deactivated, room archived, address changed,
-- platform admin), 'expired', 'not_ready' (the account has not finished its
-- own first invite: it sets its password first), 'revoked' (whoever last set
-- the rights, the inviter or the admin who edited the row after, may no
-- longer grant them: not an active owner or admin:edit member of the room
-- nor a platform admin; for an owner invitation, not an owner or a platform
-- admin). Writes the membership with the rights granted at invite time,
-- less any module the room has switched off since (an existing membership of
-- the room is kept as it is), and the audit row member.joined in the room.
create or replace function public.room_invitation_accept(p_link_hash text, p_user_id uuid, p_max_age_s integer)
returns table (status text, organization_id uuid, member_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.room_invitations%rowtype;
  u auth.users%rowtype;
  v_user uuid;
  v_member uuid;
  v_created boolean := false;
  v_access jsonb;
begin
  if p_link_hash is null or p_link_hash !~ '^[0-9a-f]{64}$' or p_user_id is null or coalesce(p_max_age_s, 0) <= 0 then
    return query select 'invalid'::text, null::uuid, null::uuid; return;
  end if;
  select x.user_id into v_user from public.room_invitations x where x.link_hash = p_link_hash;
  if v_user is null then
    return query select 'invalid'::text, null::uuid, null::uuid; return;
  end if;
  if v_user <> p_user_id then
    return query select 'wrong_account'::text, null::uuid, null::uuid; return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('room-invitation:' || v_user::text, 0));
  select * into u from auth.users x where x.id = v_user for share;
  select * into i from public.room_invitations x where x.link_hash = p_link_hash and x.user_id = v_user for update;
  if not found or u.id is null or u.deleted_at is not null or i.status <> 'pending' or not i.is_active then
    return query select 'invalid'::text, null::uuid, null::uuid; return;
  end if;
  if clock_timestamp() - i.link_issued_at > make_interval(secs => p_max_age_s) then
    return query select 'expired'::text, null::uuid, null::uuid; return;
  end if;
  if not exists (select 1 from public.organizations o where o.id = i.organization_id and o.archived_at is null)
     or lower(u.email) is distinct from i.email
     or exists (select 1 from public.platform_admins pa where pa.user_id = u.id)
     or (u.banned_until is not null and u.banned_until > now()) then
    return query select 'invalid'::text, null::uuid, null::uuid; return;
  end if;
  if exists (select 1 from public.invite_claims c where c.user_id = u.id and c.enrolled_at is null) then
    return query select 'not_ready'::text, null::uuid, null::uuid; return;
  end if;
  -- The grant still stands: whoever last set these rights may still give them.
  if not public.room_invitation_grant_holds(i) then
    return query select 'revoked'::text, null::uuid, null::uuid; return;
  end if;
  -- Modules the room has switched off since are dropped ('admin' is never off).
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_access
    from jsonb_each(i.module_access) e
    join public.organizations o on o.id = i.organization_id
   where e.key = 'admin' or e.key = any (o.enabled_modules);

  select m.id into v_member from public.organization_members m
   where m.organization_id = i.organization_id and m.user_id = v_user for update;
  if v_member is null then
    -- The invitation's id and creation time: the row keeps its id and its place on the team screen.
    insert into public.organization_members (id, organization_id, user_id, is_owner, is_active, title, module_access, created_at)
    values (i.id, i.organization_id, v_user, i.is_owner, true, i.title, v_access, i.created_at)
    returning id into v_member;
    v_created := true;
  end if;
  update public.room_invitations x set status = 'accepted', decided_at = clock_timestamp() where x.id = i.id;
  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (i.organization_id, 'member', v_member, 'member.joined', v_user,
          jsonb_build_object('membership', case when v_created then 'created' else 'kept' end));
  return query select 'joined'::text, i.organization_id, v_member;
end;
$$;

-- Decline: 'declined', 'wrong_account', 'invalid', 'expired'. Only the
-- invitation's state changes; nothing is written where the room can read it.
create or replace function public.room_invitation_decline(p_link_hash text, p_user_id uuid, p_max_age_s integer)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.room_invitations%rowtype;
  v_user uuid;
begin
  if p_link_hash is null or p_link_hash !~ '^[0-9a-f]{64}$' or p_user_id is null or coalesce(p_max_age_s, 0) <= 0 then
    return 'invalid';
  end if;
  select x.user_id into v_user from public.room_invitations x where x.link_hash = p_link_hash;
  if v_user is null then
    return 'invalid';
  end if;
  if v_user <> p_user_id then
    return 'wrong_account';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('room-invitation:' || v_user::text, 0));
  perform 1 from auth.users x where x.id = v_user for share;
  select * into i from public.room_invitations x where x.link_hash = p_link_hash and x.user_id = v_user for update;
  if not found or i.status <> 'pending' or not i.is_active then
    return 'invalid';
  end if;
  if clock_timestamp() - i.link_issued_at > make_interval(secs => p_max_age_s) then
    return 'expired';
  end if;
  update public.room_invitations x set status = 'declined', decided_at = clock_timestamp() where x.id = i.id;
  return 'declined';
end;
$$;

-- ── the room's admins change an invitation like a member ───────────────────
-- Title, rights, owner flag and active state of invitation p_id of p_org (the
-- full new state; the server computed it under its own rules: grant ceiling,
-- owner flag, self). Re-checked here, as member_deactivate does for members:
-- the room is live; p_by is a platform admin or an active owner or admin:edit
-- member; an owner's row (before or after) is changed only by an owner or a
-- platform admin; the version is p_expected_updated_at; the room keeps a live
-- owner (only a row that still counts as one is checked).
--
-- Deactivation voids the link: an existing account's invitation link here;
-- for a new account, exactly what member_deactivate (0001c) does to an
-- un-enrolled member: the claim's link, its Continue session binding and its
-- preparation go, every session and one-time token of the account ends, and
-- the account is banned again, so only a new link (after re-activation)
-- opens it. `link_voided` is true for EVERY deactivation of an active row
-- (review round 3, H1): it reaches the room's audit, and whether a link was
-- really outstanding (declined, held back, expired by the cap, never bound)
-- is exactly what the room must not learn.
--
-- Locks, in the invite flow's order: the account's advisory lock, its
-- auth.users row, its claim, then this row; the room row last. The row's
-- account is read without a lock first; when the server binds the row in the
-- meantime (after the inviter's answer), the locks are dropped and taken
-- again for the bound account (a subtransaction per try), so the answer never
-- depends on where the binding was (review round 3, L4).
--
-- A row accepted meanwhile (the person set their password or pressed Join
-- while this waited for the locks) is now a membership with the same id: the
-- change is applied to it, under the same locks, with the rules
-- member_deactivate and the member form apply (owner_only,
-- cannot_deactivate_self, last_owner by guard_last_owner), so the admin's
-- intent stands (review round 3, M1).
--
-- Raises invalid_input, forbidden, not_found, stale_record, owner_only,
-- last_owner, cannot_deactivate_self. Returns whether a link was voided (see
-- above) and the row's (or membership's) new version.
create or replace function public.room_invitation_update(
  p_org uuid, p_id uuid, p_expected_updated_at timestamptz, p_by uuid,
  p_is_owner boolean, p_is_active boolean, p_title text, p_module_access jsonb
)
returns table (link_voided boolean, updated_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  a public.organization_members%rowtype;
  i public.room_invitations%rowtype;
  c public.invite_claims%rowtype;
  m public.organization_members%rowtype;
  v_platform boolean;
  v_user uuid;
  v_try integer := 0;
  v_locked boolean := false;
  v_voided boolean := false;
  v_version timestamptz;
begin
  if p_org is null or p_id is null or p_expected_updated_at is null or p_by is null
     or p_is_owner is null or p_is_active is null or p_module_access is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_org and o.archived_at is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_platform := exists (select 1 from public.platform_admins pa where pa.user_id = p_by);
  select * into a from public.organization_members x where x.organization_id = p_org and x.user_id = p_by and x.is_active;
  if not v_platform and not coalesce(a.id is not null and (a.is_owner or (a.module_access ->> 'admin') = 'edit'), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  while not v_locked loop
    v_try := v_try + 1;
    begin
      -- Whose row (unlocked: the user row is locked first).
      select x.user_id into v_user from public.room_invitations x where x.id = p_id and x.organization_id = p_org;
      c := null;
      if v_user is not null then
        perform pg_advisory_xact_lock(hashtextextended('room-invitation:' || v_user::text, 0));
        perform 1 from auth.users u where u.id = v_user for update;
        select * into c from public.invite_claims x where x.user_id = v_user for update;
      end if;
      select * into i from public.room_invitations x where x.id = p_id and x.organization_id = p_org for update;
      if not found then
        raise exception 'not_found' using errcode = 'P0002';
      end if;
      if i.user_id is distinct from v_user then
        -- Bound meanwhile: drop these locks (the subtransaction) and take them again for the account.
        raise exception 'room_invitation_rebound' using errcode = 'P0001';
      end if;
      v_locked := true;
    exception when raise_exception then
      if sqlerrm <> 'room_invitation_rebound' or v_try >= 3 then
        raise;
      end if;
    end;
  end loop;

  if i.updated_at <> p_expected_updated_at then
    raise exception 'stale_record' using errcode = 'P0001';
  end if;

  if i.status = 'accepted' then
    -- The person finished meanwhile: the same change, to the membership with this id, by the member rules.
    select * into m from public.organization_members x where x.organization_id = p_org and x.user_id = i.user_id for update;
    if not found then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if m.user_id = p_by and m.is_active and not p_is_active then
      raise exception 'cannot_deactivate_self' using errcode = '42501';
    end if;
    if (m.is_owner or p_is_owner) and not v_platform and not coalesce(a.is_owner, false) then
      raise exception 'owner_only' using errcode = '42501';
    end if;
    -- guard_last_owner (on this UPDATE) keeps the room's last owner.
    update public.organization_members x
       set is_owner = p_is_owner, is_active = p_is_active, title = p_title, module_access = p_module_access
     where x.id = m.id
    returning x.updated_at into v_version;
    return query select (m.is_active and not p_is_active), v_version;
    return;
  end if;

  perform 1 from public.organizations o where o.id = p_org for no key update;
  if (i.is_owner or p_is_owner) and not v_platform and not coalesce(a.is_owner, false) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if public.room_invitation_counts_as_owner(i) and not (p_is_owner and p_is_active)
     and public.room_live_owner_count(p_org, null, i.id) = 0 then
    raise exception 'last_owner' using errcode = '23514';
  end if;

  if i.is_active and not p_is_active then
    v_voided := true;
    if i.kind = 'new' and c.id is not null and c.organization_id = p_org and c.enrolled_at is null then
      -- member_deactivate's void (0001c), for a new account still pending here.
      update public.invite_claims x set link_hash = null, prepared_at = null, enroll_session_id = null where x.id = c.id;
      perform public.invite_end_sessions(v_user);
      update auth.users u set banned_until = now() + interval '100 years' where u.id = v_user;
    end if;
  end if;
  update public.room_invitations x
     set is_owner = p_is_owner,
         is_active = p_is_active,
         title = p_title,
         module_access = p_module_access,
         updated_by = p_by,
         link_hash = case when v_voided and x.kind = 'existing' then null else x.link_hash end,
         link_issued_at = case when v_voided and x.kind = 'existing' then null else x.link_issued_at end
   where x.id = i.id
  returning x.updated_at into v_version;
  return query select v_voided, v_version;
end;
$$;

-- ── who may still give what a pending row grants ───────────────────────────
-- Whoever last set the row's rights (the admin who last asked for a link or
-- edited it, else the inviter) is still a platform admin, or an active owner
-- or admin:edit member of the room; for an owner row, an owner or a platform
-- admin. Join, enrolment and the Continue of a new account's link check it,
-- so a grant made by someone who has since lost the right is never applied.
create or replace function public.room_invitation_grant_holds(i public.room_invitations)
returns boolean
language sql stable security definer set search_path = '' as $$
  with g as (select coalesce(i.updated_by, i.created_by) as id)
  select exists (select 1 from public.platform_admins pa, g where pa.user_id = g.id)
      or exists (select 1 from public.organization_members m, g
                  where m.organization_id = i.organization_id and m.user_id = g.id and m.is_active
                    and (m.is_owner or (not i.is_owner and (m.module_access ->> 'admin') = 'edit')));
$$;

-- The room asks for a link for pending row p_id: whatever comes of it, this is
-- when (the last-owner rule counts an owner row for 7 days from here), and
-- p_by (who passed the server's rules for it) now stands behind its grant.
-- Called first by every link request of every kind of row, before anything
-- else is known (review round 3, L3). Raises not_found (no active pending
-- row: the server refused before anyway).
create or replace function public.room_invitation_touch(p_org uuid, p_id uuid, p_by uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.room_invitations x
     set link_requested_at = clock_timestamp(), updated_by = coalesce(p_by, x.updated_by)
   where x.id = p_id and x.organization_id = p_org and x.status <> 'accepted' and x.is_active;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
end;
$$;

-- Before Continue opens a new account's link (src/lib/actions/auth.ts): false
-- when the link's account has a pending row in the claim's room whose grant
-- no longer holds (room_invitation_grant_holds). A plain read; true for
-- anything else (a link of a member invited before 0026, an unknown token).
create or replace function public.invite_link_grant_holds(p_link_hash text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.invite_claims c
      join public.room_invitations r on r.organization_id = c.organization_id and r.user_id = c.user_id
     where p_link_hash ~ '^[0-9a-f]{64}$' and c.link_hash = p_link_hash
       and r.kind = 'new' and r.status = 'pending' and r.is_active
       and not public.room_invitation_grant_holds(r));
$$;

-- ── a new account's row ───────────────────────────────────────────────────
-- Binds pending row p_id of p_org to the account the invite flow just created
-- (or resumed) for its address: kind 'new'. Only an unbound pending row, only
-- the account whose claim is this room's and not enrolled, whose Auth email
-- is the row's address. Called before invite_issue, which then checks the
-- row's active state under its locks. Raises not_found, invalid_input.
create or replace function public.room_invitation_bind_new(p_org uuid, p_id uuid, p_user_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  i public.room_invitations%rowtype;
begin
  if p_org is null or p_id is null or p_user_id is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('room-invitation:' || p_user_id::text, 0));
  perform 1 from auth.users u where u.id = p_user_id for update;
  perform 1 from public.invite_claims c where c.user_id = p_user_id or c.email = (select lower(u.email) from auth.users u where u.id = p_user_id) for update;
  select * into i from public.room_invitations x where x.id = p_id and x.organization_id = p_org and x.status = 'pending' for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if i.user_id = p_user_id and i.kind = 'new' then
    return;
  end if;
  if i.user_id is not null
     or not exists (select 1 from auth.users u where u.id = p_user_id and lower(u.email) = i.email)
     or not exists (select 1 from public.invite_claims c
                     where c.organization_id = p_org and c.enrolled_at is null and c.email = i.email
                       and (c.user_id is null or c.user_id = p_user_id))
     or exists (select 1 from public.room_invitations x where x.organization_id = p_org and x.user_id = p_user_id) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.room_invitations x set user_id = p_user_id, kind = 'new' where x.id = i.id;
end;
$$;

-- ── 0001c's invite_issue, with the pending row ─────────────────────────────
-- Unchanged from 0001c except: a new account invited after this migration has
-- no membership until it enrols, but a pending row of kind 'new' in p_org; it
-- stands where the membership stood for every rule here (read under a share
-- lock, after the user and the claim: a deactivation of the row either
-- committed before, refused, or waits). A membership, when there
-- is one (every member invited before this migration), decides as before.
create or replace function public.invite_issue(p_user_id uuid, p_org uuid, p_by uuid, p_actor text, p_purpose text, p_link_hash text)
returns table (previous_organization_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  u auth.users%rowtype;
  c public.invite_claims%rowtype;
  v_email text;
  v_active boolean;
  v_row uuid;
  v_refuse text := case when p_purpose = 'relink' then 'invite_not_pending' else 'invite_unavailable' end;
begin
  if p_actor not in ('room_admin', 'platform') or p_purpose not in ('invite', 'relink') or p_link_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into u from auth.users x where x.id = p_user_id for update;
  if not found then
    raise exception '%', v_refuse using errcode = 'P0002';
  end if;
  v_email := lower(u.email);
  if exists (select 1 from public.platform_admins pa where pa.user_id = u.id) then
    raise exception '%', case when p_actor = 'platform' then 'invite_platform_admin' else v_refuse end using errcode = '42501';
  end if;

  select * into c from public.invite_claims x where x.user_id = u.id for update;
  if not found then
    select * into c from public.invite_claims x where x.email = v_email for update;
  end if;
  -- null: no membership of p_org.
  select m.is_active into v_active from public.organization_members m
   where m.user_id = u.id and m.organization_id = p_org for share;
  -- 0026: no membership, but this room's pending row of a new account: it stands where the membership stood.
  if v_active is null then
    select ri.id, ri.is_active into v_row, v_active from public.room_invitations ri
     where ri.organization_id = p_org and ri.user_id = u.id and ri.kind = 'new' and ri.status = 'pending' for share;
  end if;

  if p_actor = 'room_admin' then
    if c.id is null or c.organization_id <> p_org or c.enrolled_at is not null then
      raise exception '%', v_refuse using errcode = '42501';
    end if;
    if c.user_id is null then
      if not (c.email = v_email and u.created_at >= c.created_at and u.last_sign_in_at is null
              and u.email_confirmed_at is null
              and not exists (select 1 from public.organization_members m where m.user_id = u.id and m.organization_id <> p_org)) then
        raise exception '%', v_refuse using errcode = '42501';
      end if;
    elsif c.user_id <> u.id or c.email <> v_email then
      raise exception '%', v_refuse using errcode = '42501';
    end if;
    if exists (select 1 from public.organization_members m where m.user_id = u.id and m.organization_id <> p_org) then
      raise exception '%', v_refuse using errcode = '42501';
    end if;
    if p_purpose = 'relink' and v_active is not true then
      raise exception '%', v_refuse using errcode = '42501';
    end if;
    -- 0026: a deactivated pending row gets no link, whatever the purpose (as Reset access refuses an inactive member).
    if v_row is not null and v_active is false then
      raise exception 'member_inactive' using errcode = '42501';
    end if;
  else
    if v_active is false then
      raise exception 'member_inactive' using errcode = '42501';
    end if;
    -- A claim on this email bound to another account: that account's email was changed.
    if c.id is not null and c.user_id is not null and c.user_id <> u.id then
      raise exception 'invite_account_mismatch' using errcode = '42501';
    end if;
    -- Re-sync this account's claim to Auth's email, unless another claim holds that email.
    if exists (select 1 from public.invite_claims x where x.email = v_email and x.id is distinct from c.id and x.user_id is not null) then
      raise exception 'invite_account_mismatch' using errcode = '42501';
    end if;
  end if;

  -- Lock down: random password, ban, no sessions, tokens, factors, other routes, phone, pending changes.
  perform public.invite_random_password(u.id);
  perform public.invite_end_sessions(u.id);
  perform public.invite_strip_routes(u.id);
  update auth.users x set banned_until = now() + interval '100 years' where x.id = u.id;

  -- The claim, replaced (a claim never moves rooms by UPDATE). The issue time
  -- is the clock now, after the locks and the lockdown: δ counts from here.
  delete from public.invite_claims x where x.user_id = u.id or x.email = v_email or x.id = c.id;
  insert into public.invite_claims (email, user_id, organization_id, created_by, link_hash, link_issued_at)
  values (v_email, u.id, p_org, p_by, p_link_hash, clock_timestamp());

  return query select c.organization_id;
end;
$$;

-- ── 0001c's invite_enroll, writing the membership ──────────────────────────
-- Unchanged from 0001c except: for each active pending row of kind 'new' of
-- the account (an invite made after this migration; normally one, the
-- claim's room), enrolling writes the membership from it (the row's id and creation time, so the team row keeps
-- its id and place; its rights, title and owner flag, less any module the
-- room has switched off since), marks the row accepted and records
-- member.joined in the room, in the same transaction. A membership that
-- already exists (every member invited before this migration) is kept as it
-- is. Lock order: the user row, the claim, the pending row, the membership.
create or replace function public.invite_enroll(p_user_id uuid, p_session_id uuid)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  c public.invite_claims%rowtype;
  r public.room_invitations%rowtype;
  v_banned boolean;
  v_access jsonb;
  v_member uuid;
  v_created boolean := false;
begin
  select (u.banned_until is not null and u.banned_until > now()) into v_banned
    from auth.users u where u.id = p_user_id for share;
  select * into c from public.invite_claims x where x.user_id = p_user_id for update;
  if not found or c.enrolled_at is not null then
    return 'free';
  end if;
  if c.enroll_session_id is null or c.enroll_session_id <> p_session_id or coalesce(v_banned, false) then
    return 'wrong_session';
  end if;
  update public.invite_claims x set enrolled_at = now(), enroll_session_id = null where x.id = c.id;
  delete from auth.sessions s where s.user_id = p_user_id and s.id <> p_session_id;
  delete from auth.one_time_tokens t where t.user_id = p_user_id;

  -- 0026: every pending row of a new account becomes its membership: the room of the claim, and any other
  -- room that invited this address as a new account before the claim moved (a platform admin's takeover
  -- moves the claim; before 0026 those memberships existed from the invite on).
  for r in select * from public.room_invitations x
            where x.user_id = p_user_id and x.kind = 'new' and x.status = 'pending'
            order by x.created_at, x.id
            for update loop
    -- Skipped (left pending, recoverable with "New invite link"): an inactive row, an archived room, a grant
    -- whose giver has lost the right (Continue refused such a link already; this is the backstop).
    if not r.is_active or not exists (select 1 from public.organizations o where o.id = r.organization_id and o.archived_at is null)
       or not public.room_invitation_grant_holds(r) then
      continue;
    end if;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_access
      from jsonb_each(r.module_access) e
      join public.organizations o on o.id = r.organization_id
     where e.key = 'admin' or e.key = any (o.enabled_modules);
    v_member := null;
    v_created := false;
    select m.id into v_member from public.organization_members m
     where m.organization_id = r.organization_id and m.user_id = p_user_id for update;
    if v_member is null then
      insert into public.organization_members (id, organization_id, user_id, is_owner, is_active, title, module_access, created_at)
      values (r.id, r.organization_id, p_user_id, r.is_owner, true, r.title, v_access, r.created_at)
      returning id into v_member;
      v_created := true;
    end if;
    update public.room_invitations x set status = 'accepted', decided_at = clock_timestamp() where x.id = r.id;
    insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
    values (r.organization_id, 'member', v_member, 'member.joined', p_user_id,
            jsonb_build_object('membership', case when v_created then 'created' else 'kept' end));
  end loop;
  return 'enrolled';
end;
$$;

revoke all on function public.guard_last_owner() from public, anon, authenticated;
revoke all on function public.room_live_owner_count(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.room_invitation_counts_as_owner(public.room_invitations) from public, anon, authenticated, service_role;
revoke all on function public.room_invitation_bind_new(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.room_invitation_grant_holds(public.room_invitations) from public, anon, authenticated, service_role;
revoke all on function public.room_invitation_touch(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.invite_link_grant_holds(text) from public, anon, authenticated;
revoke all on function public.invite_issue(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.invite_enroll(uuid, uuid) from public, anon, authenticated;
revoke all on function public.room_invitation_delivery(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text) from public, anon, authenticated;
revoke all on function public.room_invitation_link(uuid, uuid, text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.room_invitation_by_link(text, integer) from public, anon, authenticated;
revoke all on function public.room_invitation_accept(text, uuid, integer) from public, anon, authenticated;
revoke all on function public.room_invitation_decline(text, uuid, integer) from public, anon, authenticated;
revoke all on function public.room_invitation_update(uuid, uuid, timestamptz, uuid, boolean, boolean, text, jsonb) from public, anon, authenticated;
grant execute on function public.room_live_owner_count(uuid, uuid, uuid) to service_role;
grant execute on function public.room_invitation_bind_new(uuid, uuid, uuid) to service_role;
grant execute on function public.room_invitation_touch(uuid, uuid, uuid) to service_role;
grant execute on function public.invite_link_grant_holds(text) to service_role;
grant execute on function public.invite_issue(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.invite_enroll(uuid, uuid) to service_role;
grant execute on function public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text) to service_role;
grant execute on function public.room_invitation_link(uuid, uuid, text, integer, integer, integer) to service_role;
grant execute on function public.room_invitation_by_link(text, integer) to service_role;
grant execute on function public.room_invitation_accept(text, uuid, integer) to service_role;
grant execute on function public.room_invitation_decline(text, uuid, integer) to service_role;
grant execute on function public.room_invitation_update(uuid, uuid, timestamptz, uuid, boolean, boolean, text, jsonb) to service_role;

-- ── Self-test ─────────────────────────────────────────────────────────────
-- Every function here: security definer, search_path = '', no client may
-- execute it; the server may run the ones it calls; clients have nothing on
-- the table; guard_last_owner is still the definer it was.
do $$
declare
  f text;
  r text;
begin
  foreach f in array array[
    'public.room_live_owner_count(uuid, uuid, uuid)', 'public.guard_last_owner()',
    'public.room_invitation_counts_as_owner(public.room_invitations)', 'public.room_invitation_bind_new(uuid, uuid, uuid)',
    'public.room_invitation_grant_holds(public.room_invitations)', 'public.room_invitation_touch(uuid, uuid, uuid)', 'public.invite_link_grant_holds(text)',
    'public.invite_issue(uuid, uuid, uuid, text, text, text)', 'public.invite_enroll(uuid, uuid)',
    'public.room_invitation_delivery(uuid, text, uuid)',
    'public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text)',
    'public.room_invitation_link(uuid, uuid, text, integer, integer, integer)',
    'public.room_invitation_by_link(text, integer)', 'public.room_invitation_accept(text, uuid, integer)',
    'public.room_invitation_decline(text, uuid, integer)',
    'public.room_invitation_update(uuid, uuid, timestamptz, uuid, boolean, boolean, text, jsonb)'] loop
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0026: % must be security definer with search_path = ''''', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0026: a client may execute %', f;
    end if;
  end loop;
  foreach f in array array[
    'public.room_live_owner_count(uuid, uuid, uuid)', 'public.room_invitation_create(uuid, text, uuid, uuid, text, text, boolean, jsonb, text)',
    'public.room_invitation_bind_new(uuid, uuid, uuid)', 'public.invite_issue(uuid, uuid, uuid, text, text, text)', 'public.invite_enroll(uuid, uuid)',
    'public.room_invitation_touch(uuid, uuid, uuid)', 'public.invite_link_grant_holds(text)',
    'public.room_invitation_link(uuid, uuid, text, integer, integer, integer)', 'public.room_invitation_by_link(text, integer)',
    'public.room_invitation_accept(text, uuid, integer)', 'public.room_invitation_decline(text, uuid, integer)',
    'public.room_invitation_update(uuid, uuid, timestamptz, uuid, boolean, boolean, text, jsonb)'] loop
    if not has_function_privilege('service_role', f, 'execute') then
      raise exception '0026: the server cannot execute %', f;
    end if;
  end loop;
  if has_function_privilege('service_role', 'public.room_invitation_delivery(uuid, text, uuid)', 'execute') then
    raise exception '0026: room_invitation_delivery is internal';
  end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.room_invitations', 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0026: % has a privilege on room_invitations', r;
    end if;
  end loop;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.room_invitations'::regclass) then
    raise exception '0026: RLS is off on room_invitations';
  end if;
end $$;

commit;
