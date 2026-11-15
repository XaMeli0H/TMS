-- 0001c. Invite claims, one-time links and the Auth lookups behind the team
-- screens (spec 5.3; Task 7 fix round 3, D1–D6).
--
-- There is no email service: an invite creates the account and hands its link
-- to an admin, so whoever holds a link IS the account, and a signed-in holder
-- can call the Auth API directly. Requests Auth has already accepted (a
-- password change, a sign-in, a link verification) may finish after any commit
-- of ours, for up to Auth's request time limit (10 s). The design therefore:
--
--   * issue (invite_issue): one transaction locks the account down — a fresh
--     random password nobody knows, a ban (Auth refuses sign-in, refresh and
--     link verification for a banned user), no sessions (Auth refuses old
--     access tokens whose session is gone), no one-time tokens, no MFA factors,
--     no sign-in route but email, no phone, no pending changes — and records
--     the hash of OUR link token on the claim. Nothing from Auth's own link
--     machinery is handed to anyone.
--   * Continue, step 1 (invite_prepare), no earlier than δ after the issue:
--     deletes sessions and tokens again (one created by a request that was in
--     flight at issue time), keeps the ban, records prepared_at.
--   * Continue, step 2 (invite_finish), no earlier than δ after step 1: a fresh
--     random password, sessions and tokens deleted again, the ban lifted, the
--     link spent. The server then mints and verifies an Auth link at once, on
--     the visitor's own client, and binds that session (invite_bind_session).
--   * set-password: only the bound session may set the password; that enrols
--     the account (invite_enroll), and every other session and token goes.
--
-- δ (src/lib/team/link-timing.ts) is twice Auth's request limit, so nothing
-- accepted before one step can still be running at the next. The ages are
-- passed in by the server and checked here under row locks.
--
-- Lock order, in every function here: the auth.users row first, then the
-- invite_claims row. (invite_prepare and invite_finish find the claim by its
-- link hash without a lock, lock the user, then lock and re-read the claim.)
-- One order means a Continue racing a new issue waits instead of deadlocking.
--
-- Times: link_issued_at and prepared_at are stamped, and ages compared, with
-- clock_timestamp() read after the locks are held, never with now() (the
-- transaction's start): a step that waited on a lock must not count the wait
-- as part of δ.
--
-- "Pending" for a room means its claim is not enrolled. An account without a
-- claim (seeded, bootstrapped) is established. Everything here is for the
-- service key only; anon and authenticated get no privilege on the table or
-- the functions, and the link hash is never returned. The functions are
-- SECURITY DEFINER (they write auth.users, auth.sessions, auth.one_time_tokens,
-- auth.mfa_factors, auth.identities), search_path is empty, names qualified.

begin;

do $$ begin
  if not has_table_privilege(current_user, 'auth.users', 'select,update') then
    raise exception '0001c: % cannot read and update auth.users', current_user;
  end if;
  if not has_table_privilege(current_user, 'auth.sessions', 'select,delete')
     or not has_table_privilege(current_user, 'auth.one_time_tokens', 'delete')
     or not has_table_privilege(current_user, 'auth.mfa_factors', 'delete')
     or not has_table_privilege(current_user, 'auth.identities', 'delete') then
    raise exception '0001c: % cannot clean sessions, tokens, factors or identities', current_user;
  end if;
  if to_regprocedure('extensions.digest(bytea, text)') is null or to_regprocedure('extensions.crypt(text, text)') is null then
    raise exception '0001c: pgcrypto is not installed in schema extensions';
  end if;
  if (select c.relrowsecurity from pg_class c where c.oid = 'auth.users'::regclass)
     and not (select r.rolbypassrls from pg_roles r where r.rolname = current_user) then
    raise exception '0001c: RLS on auth.users would hide users from %', current_user;
  end if;
end $$;

-- ── invite_claims ─────────────────────────────────────────────────────────
-- One row per account our flow created or last issued a link for. The unique
-- email is the arbiter when two requests invite the same new address at once:
-- the claim is inserted before the Auth user exists, and the loser of the
-- insert creates nothing. user_id is null only until invite_issue binds it.

-- no client access: invite claims decide who may receive a one-time link;
-- service role only (src/lib/platform/invite-core.ts).
create table public.invite_claims (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(btrim(email)) and length(email) between 3 and 254),
  user_id uuid unique references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  -- sha256 (hex) of our outstanding link token; null when none is outstanding.
  link_hash text unique check (link_hash ~ '^[0-9a-f]{64}$'),
  link_issued_at timestamptz,
  -- Continue, step 1 ran (δ must pass before step 2).
  prepared_at timestamptz,
  -- The session Continue created; only it may set the first password.
  enroll_session_id uuid,
  -- The password was set on that session.
  enrolled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invite_claims_link_issued check (link_hash is null or (user_id is not null and link_issued_at is not null))
);

create index invite_claims_organization_id_idx on public.invite_claims (organization_id);

create trigger invite_claims_set_updated_at
  before update on public.invite_claims
  for each row execute function public.set_updated_at();
-- A claim never moves to another room by UPDATE; invite_issue replaces the row.
create trigger invite_claims_prevent_org_change
  before update on public.invite_claims
  for each row execute function public.prevent_org_change();

alter table public.invite_claims enable row level security;

-- Deny-all for signed-in users. It grants nothing (there is no permissive
-- policy and no table privilege either); it exists so every table with
-- organization_id states its client access in a policy.
create policy "invite_claims no client access" on public.invite_claims
  as restrictive for all to authenticated
  using (false) with check (false);

revoke all on table public.invite_claims from public, anon, authenticated;
grant select, insert, update, delete on table public.invite_claims to service_role;

-- ── internal helpers (no grant to anyone) ─────────────────────────────────

-- Ends every session (refresh tokens go by cascade) and kills every one-time token.
create or replace function public.invite_end_sessions(p_user_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from auth.sessions s where s.user_id = p_user_id;
  delete from auth.one_time_tokens t where t.user_id = p_user_id;
  update auth.users u
     set confirmation_token = '', recovery_token = '', email_change_token_new = '',
         email_change_token_current = '', reauthentication_token = '', phone_change_token = ''
   where u.id = p_user_id;
end;
$$;

-- A fresh random password nobody learns (the old one stops working).
create or replace function public.invite_random_password(p_user_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  update auth.users u
     set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf', 10)),
         updated_at = now()
   where u.id = p_user_id;
end;
$$;

-- Every sign-in route but email and password goes, with anything pending: MFA
-- factors, other identities, the phone, pending email and phone changes. Run at
-- the issue and again at both Continue steps: a session that was still being
-- created at the issue could set up a change before it is ended.
create or replace function public.invite_strip_routes(p_user_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from auth.mfa_factors f where f.user_id = p_user_id;
  delete from auth.identities i where i.user_id = p_user_id and i.provider <> 'email';
  update auth.users x
     set phone = null, phone_confirmed_at = null, phone_change = '', phone_change_sent_at = null,
         email_change = '', email_change_sent_at = null, email_change_confirm_status = 0
   where x.id = p_user_id;
end;
$$;

revoke all on function public.invite_end_sessions(uuid) from public, anon, authenticated, service_role;
revoke all on function public.invite_random_password(uuid) from public, anon, authenticated, service_role;
revoke all on function public.invite_strip_routes(uuid) from public, anon, authenticated, service_role;

-- ── lookups ───────────────────────────────────────────────────────────────

-- The Auth user with this email (case-insensitive), or null.
create or replace function public.auth_user_by_email(p_email text)
returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id
    from auth.users u
   where lower(u.email) = lower(btrim(p_email))
     and not u.is_sso_user
     and u.deleted_at is null
   order by u.created_at, u.id
   limit 1;
$$;

-- Everything the invite decisions need about one account, by email or user id.
--   enrolled:       no claim bound to the user (established), or its claim is enrolled;
--   email_mismatch: the user's Auth email differs from its claim's email;
--   half_finished:  a claim without user_id next to an Auth user with the claim's
--                   email, created not earlier than the claim, never signed in,
--                   unconfirmed, in no room — that claim's own unfinished invite.
create or replace function public.invite_account_state(p_email text, p_user_id uuid)
returns table (
  user_id uuid, auth_email text, claim_id uuid, claim_email text, claim_organization_id uuid,
  claim_user_id uuid, enrolled boolean, email_mismatch boolean, half_finished boolean,
  is_platform_admin boolean, rooms uuid[]
)
language plpgsql stable security definer set search_path = '' as $$
declare
  u auth.users%rowtype;
  c public.invite_claims%rowtype;
begin
  if p_user_id is not null then
    select * into u from auth.users x where x.id = p_user_id;
  elsif p_email is not null then
    select * into u from auth.users x
     where lower(x.email) = lower(btrim(p_email)) and not x.is_sso_user and x.deleted_at is null
     order by x.created_at, x.id limit 1;
  end if;

  select * into c from public.invite_claims x
   where (u.id is not null and x.user_id = u.id)
      or (p_email is not null and x.email = lower(btrim(p_email)))
      or (u.id is not null and x.email = lower(u.email))
   order by (x.user_id = u.id) desc nulls last
   limit 1;

  -- No Auth user at this email, but the claim is bound to one: its email changed in Auth.
  if u.id is null and c.user_id is not null then
    select * into u from auth.users x where x.id = c.user_id;
  end if;

  return query select
    u.id,
    lower(u.email::text),
    c.id,
    c.email,
    c.organization_id,
    c.user_id,
    case when u.id is null then false
         when c.id is null or c.user_id is distinct from u.id then true
         else c.enrolled_at is not null end,
    (u.id is not null and c.user_id = u.id and c.email <> lower(u.email)),
    (u.id is not null and c.id is not null and c.user_id is null
      and c.email = lower(u.email)
      and u.created_at >= c.created_at
      and u.last_sign_in_at is null
      and u.email_confirmed_at is null
      and not exists (select 1 from public.organization_members m where m.user_id = u.id)),
    (u.id is not null and exists (select 1 from public.platform_admins pa where pa.user_id = u.id)),
    coalesce((select array_agg(m.organization_id order by m.organization_id)
                from public.organization_members m where m.user_id = u.id), '{}'::uuid[]);
end;
$$;

-- Email, name, last sign-in and invite state of the given users, limited to
-- those who are members (active or not) of room p_org.
--   claim_state: 'none' (no claim: established), 'enrolled', 'mismatch' (Auth
--                email differs from the claim), 'pending_here' (this room's claim,
--                not enrolled), 'pending_elsewhere' (another room's, not enrolled).
--   is_platform_admin, in_other_room: for 'pending_here' always, and for every
--   row when p_full (the caller is a platform admin); false otherwise.
create or replace function public.team_auth_directory(p_org uuid, p_user_ids uuid[], p_full boolean default false)
returns table (
  user_id uuid, email text, full_name text, last_sign_in_at timestamptz,
  claim_state text, is_platform_admin boolean, in_other_room boolean
)
language sql stable security definer set search_path = '' as $$
  with base as (
    select m.user_id, u.email::text as email, coalesce(p.full_name, '') as full_name, u.last_sign_in_at,
           case
             when c.id is null then 'none'
             when c.email <> lower(u.email) then 'mismatch'
             when c.enrolled_at is not null then 'enrolled'
             when c.organization_id = p_org then 'pending_here'
             else 'pending_elsewhere'
           end as claim_state
      from public.organization_members m
      join auth.users u on u.id = m.user_id
      left join public.profiles p on p.id = m.user_id
      left join public.invite_claims c on c.user_id = m.user_id
     where m.organization_id = p_org
       and m.user_id = any (p_user_ids)
  )
  select b.user_id, b.email, b.full_name, b.last_sign_in_at, b.claim_state,
         (p_full or b.claim_state = 'pending_here')
           and exists (select 1 from public.platform_admins pa where pa.user_id = b.user_id),
         (p_full or b.claim_state = 'pending_here')
           and exists (select 1 from public.organization_members o where o.user_id = b.user_id and o.organization_id <> p_org)
    from base b;
$$;

-- ── D1: issue ─────────────────────────────────────────────────────────────
-- Locks the account down and gives its claim to p_org with our link's hash.
-- p_actor 'room_admin' | 'platform'; p_purpose 'invite' (create, resume) |
-- 'relink' (an existing member of p_org). Re-checked under the locks:
--   room admin: the claim is p_org's and not enrolled, bound to this user with
--     the same email (or the half-finished shape when not yet bound); for
--     'relink' an active membership in p_org and none elsewhere, for 'invite'
--     no membership outside p_org; never a platform admin's account;
--   platform: never a platform admin's account; never a deactivated
--     membership of p_org (member_inactive); a claim whose email Auth no
--     longer has is re-synced to Auth's email, unless another claim holds it.
-- The account's membership of p_org, if any, is read under a share lock
-- (after the user row: lock order user, claim, membership), so a deactivation
-- either committed before this check (refused) or waits for the issue to
-- commit; the server's earlier check of the same rule is only a fast path.
-- Raises invite_unavailable / invite_not_pending (room admin, by purpose),
-- invite_platform_admin, member_inactive, invite_account_mismatch. Returns the
-- previous claim's room.
create or replace function public.invite_issue(p_user_id uuid, p_org uuid, p_by uuid, p_actor text, p_purpose text, p_link_hash text)
returns table (previous_organization_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  u auth.users%rowtype;
  c public.invite_claims%rowtype;
  v_email text;
  v_active boolean;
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

-- ── D3: Continue, two steps ───────────────────────────────────────────────

-- Step 1. 'ok' (with prepared_at), 'invalid', 'too_young', 'expired'. Idempotent:
-- a second press neither moves prepared_at nor fails.
create or replace function public.invite_prepare(p_link_hash text, p_min_age_s integer, p_max_age_s integer)
returns table (status text, prepared_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  c public.invite_claims%rowtype;
  v_user uuid;
  v_now timestamptz;
begin
  -- Lock order: the user, then the claim (re-read under its lock: an issue
  -- that committed meanwhile replaced it, and the old hash is then unknown).
  select x.user_id into v_user from public.invite_claims x where x.link_hash = p_link_hash;
  if v_user is null then
    return query select 'invalid'::text, null::timestamptz; return;
  end if;
  perform 1 from auth.users u where u.id = v_user for update;
  select * into c from public.invite_claims x where x.link_hash = p_link_hash and x.user_id = v_user for update;
  if not found then
    return query select 'invalid'::text, null::timestamptz; return;
  end if;
  v_now := clock_timestamp();
  if v_now - c.link_issued_at > make_interval(secs => p_max_age_s) then
    return query select 'expired'::text, null::timestamptz; return;
  end if;
  if v_now - c.link_issued_at < make_interval(secs => p_min_age_s) then
    return query select 'too_young'::text, null::timestamptz; return;
  end if;
  perform public.invite_end_sessions(c.user_id);
  perform public.invite_strip_routes(c.user_id);
  update auth.users u set banned_until = now() + interval '100 years' where u.id = c.user_id;
  update public.invite_claims x set prepared_at = coalesce(x.prepared_at, clock_timestamp()) where x.id = c.id
  returning x.prepared_at into c.prepared_at;
  return query select 'ok'::text, c.prepared_at;
end;
$$;

-- Step 2. 'ok' (with user id and email), 'invalid', 'expired', 'not_prepared',
-- 'too_young'. Spends the link: a fresh random password, no sessions or
-- tokens, the ban lifted. The server then signs the visitor in at once.
create or replace function public.invite_finish(p_link_hash text, p_min_age_s integer, p_max_age_s integer)
returns table (status text, user_id uuid, email text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  c public.invite_claims%rowtype;
  v_user uuid;
  v_email text;
  v_now timestamptz;
begin
  -- Lock order: the user, then the claim (re-read under its lock).
  select x.user_id into v_user from public.invite_claims x where x.link_hash = p_link_hash;
  if v_user is null then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_user for update;
  select * into c from public.invite_claims x where x.link_hash = p_link_hash and x.user_id = v_user for update;
  if not found then
    return query select 'invalid'::text, null::uuid, null::text; return;
  end if;
  v_now := clock_timestamp();
  if v_now - c.link_issued_at > make_interval(secs => p_max_age_s) then
    return query select 'expired'::text, null::uuid, null::text; return;
  end if;
  if c.prepared_at is null then
    return query select 'not_prepared'::text, null::uuid, null::text; return;
  end if;
  if v_now - c.prepared_at < make_interval(secs => p_min_age_s) then
    return query select 'too_young'::text, null::uuid, null::text; return;
  end if;
  perform public.invite_random_password(c.user_id);
  perform public.invite_end_sessions(c.user_id);
  perform public.invite_strip_routes(c.user_id);
  update auth.users u set banned_until = null where u.id = c.user_id;
  update public.invite_claims x
     set link_hash = null, prepared_at = null, enroll_session_id = null
   where x.id = c.id;
  return query select 'ok'::text, c.user_id, v_email;
end;
$$;

-- Binds the session Continue just created; only it may set the first password.
-- Lock order: the user row first. A banned account is refused (fix round 1,
-- review C2): finish lifts the ban, so a ban here means the claim was voided
-- (member_deactivate) or re-issued after this Continue began; a session Auth
-- created for it after that commit is ended here, not bound.
create or replace function public.invite_bind_session(p_user_id uuid, p_session_id uuid)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  n integer;
  v_banned boolean;
begin
  select (u.banned_until is not null and u.banned_until > now()) into v_banned
    from auth.users u where u.id = p_user_id for update;
  if not found then
    return false;
  end if;
  if v_banned then
    perform public.invite_end_sessions(p_user_id);
    return false;
  end if;
  update public.invite_claims x
     set enroll_session_id = p_session_id
   where x.user_id = p_user_id and x.enrolled_at is null and x.link_hash is null
     and exists (select 1 from auth.sessions s where s.id = p_session_id and s.user_id = p_user_id);
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- ── D4: enrolment ─────────────────────────────────────────────────────────

-- 'free' (no claim, or already enrolled: nothing to check), 'bound' (this is
-- the session Continue created), 'wrong_session'.
create or replace function public.invite_enroll_check(p_user_id uuid, p_session_id uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select case
           when c.id is null or c.enrolled_at is not null then 'free'
           when c.enroll_session_id is not null and c.enroll_session_id = p_session_id then 'bound'
           else 'wrong_session'
         end
    from (select 1) one
    left join public.invite_claims c on c.user_id = p_user_id;
$$;

-- After the password was set on the bound session: 'enrolled' (and every other
-- session and all tokens of the account are gone), 'free', 'wrong_session'.
-- A banned account (a voided or re-issued claim) is 'wrong_session' (fix round
-- 1, review C2); the user row is read under a share lock first (lock order:
-- the user, then the claim), so a deactivation in flight is waited for.
create or replace function public.invite_enroll(p_user_id uuid, p_session_id uuid)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  c public.invite_claims%rowtype;
  v_banned boolean;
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
  return 'enrolled';
end;
$$;

-- ── Deactivation: the unused link dies with the membership ─────────────────
-- Deactivates member p_member_id of p_org for actor p_by (the server passes the
-- session's user after its own guard and rules) and, in the same transaction,
-- voids that room's un-enrolled claim of the person: the link, the Continue
-- session binding and the preparation go, every session and one-time token of
-- the account ends, and the account is locked again (banned), as after an
-- issue with no link outstanding. The claim stays this room's and pending, so
-- after a re-activation the room can issue a new link; the old one never works
-- again. An enrolled claim, another room's claim, or no claim: untouched.
--
-- Lock order of the invite functions: the auth.users row, then the claim, then
-- the membership (the membership's own triggers follow: guard_last_owner locks
-- the room row when a live owner would go). A deactivation and an issue on the
-- same account therefore queue instead of deadlocking, and neither can see the
-- other half-done.
--
-- The service key bypasses RLS and guard_member_owner, so their rules are
-- re-checked here: the room is not archived; the actor is a platform admin or
-- an active owner or admin:edit member of p_org; an owner's row is changed
-- only by an active owner or a platform admin; nobody deactivates himself.
-- guard_last_owner still runs (last_owner). Raises invalid_input, forbidden,
-- not_found, stale_record (p_expected_updated_at is not the row's version),
-- cannot_deactivate_self, owner_only, last_owner. Returns true when a link was
-- voided (a link was outstanding or a Continue session bound). A member who
-- is already inactive keeps that state; the claim is still voided (idempotent).
create or replace function public.member_deactivate(p_org uuid, p_member_id uuid, p_expected_updated_at timestamptz, p_by uuid)
returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid;
  v_platform boolean;
  a public.organization_members%rowtype;
  m public.organization_members%rowtype;
  c public.invite_claims%rowtype;
  v_voided boolean := false;
begin
  if p_org is null or p_member_id is null or p_expected_updated_at is null or p_by is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_org and o.archived_at is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_platform := exists (select 1 from public.platform_admins pa where pa.user_id = p_by);
  select * into a from public.organization_members x where x.organization_id = p_org and x.user_id = p_by and x.is_active;
  -- A missing `admin` key (null) must never pass: coalesce to false (fix round 1, review C1).
  if not v_platform and not coalesce(a.id is not null and (a.is_owner or (a.module_access ->> 'admin') = 'edit'), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Whose membership (unlocked: the user row is locked first).
  select x.user_id into v_user from public.organization_members x where x.id = p_member_id and x.organization_id = p_org;
  if v_user is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform 1 from auth.users u where u.id = v_user for update;
  select * into c from public.invite_claims x where x.user_id = v_user for update;
  select * into m from public.organization_members x where x.id = p_member_id and x.organization_id = p_org for update;
  if not found or m.user_id <> v_user then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if m.updated_at <> p_expected_updated_at then
    -- An explicit code like the other refusals; P0001, not 40001 (a serialization failure did not reach the client with its message).
    raise exception 'stale_record' using errcode = 'P0001';
  end if;
  if m.user_id = p_by then
    raise exception 'cannot_deactivate_self' using errcode = '42501';
  end if;
  if m.is_owner and not v_platform and not coalesce(a.is_owner, false) then
    raise exception 'owner_only' using errcode = '42501';
  end if;

  if m.is_active then
    update public.organization_members x set is_active = false where x.id = m.id;
  end if;

  if c.id is not null and c.organization_id = p_org and c.enrolled_at is null then
    -- True only when a link was outstanding or a Continue session was bound (fix round 1, Minor 1).
    v_voided := c.link_hash is not null or c.enroll_session_id is not null;
    update public.invite_claims x set link_hash = null, prepared_at = null, enroll_session_id = null where x.id = c.id;
    perform public.invite_end_sessions(v_user);
    update auth.users u set banned_until = now() + interval '100 years' where u.id = v_user;
    return v_voided;
  end if;
  return false;
end;
$$;

revoke all on function public.auth_user_by_email(text) from public, anon, authenticated;
revoke all on function public.invite_account_state(text, uuid) from public, anon, authenticated;
revoke all on function public.team_auth_directory(uuid, uuid[], boolean) from public, anon, authenticated;
revoke all on function public.invite_issue(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.invite_prepare(text, integer, integer) from public, anon, authenticated;
revoke all on function public.invite_finish(text, integer, integer) from public, anon, authenticated;
revoke all on function public.invite_bind_session(uuid, uuid) from public, anon, authenticated;
revoke all on function public.invite_enroll_check(uuid, uuid) from public, anon, authenticated;
revoke all on function public.invite_enroll(uuid, uuid) from public, anon, authenticated;
grant execute on function public.auth_user_by_email(text) to service_role;
grant execute on function public.invite_account_state(text, uuid) to service_role;
grant execute on function public.team_auth_directory(uuid, uuid[], boolean) to service_role;
grant execute on function public.invite_issue(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.invite_prepare(text, integer, integer) to service_role;
grant execute on function public.invite_finish(text, integer, integer) to service_role;
grant execute on function public.invite_bind_session(uuid, uuid) to service_role;
grant execute on function public.invite_enroll_check(uuid, uuid) to service_role;
grant execute on function public.invite_enroll(uuid, uuid) to service_role;
revoke all on function public.member_deactivate(uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.member_deactivate(uuid, uuid, timestamptz, uuid) to service_role;

-- ── Self-test ─────────────────────────────────────────────────────────────
-- Every function here: security definer, search_path = '', no client may execute it.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.invite_end_sessions(uuid)', 'public.invite_random_password(uuid)', 'public.invite_strip_routes(uuid)',
    'public.auth_user_by_email(text)', 'public.invite_account_state(text, uuid)', 'public.team_auth_directory(uuid, uuid[], boolean)',
    'public.invite_issue(uuid, uuid, uuid, text, text, text)', 'public.invite_prepare(text, integer, integer)',
    'public.invite_finish(text, integer, integer)', 'public.invite_bind_session(uuid, uuid)', 'public.invite_enroll_check(uuid, uuid)',
    'public.invite_enroll(uuid, uuid)', 'public.member_deactivate(uuid, uuid, timestamptz, uuid)'] loop
    if not exists (select 1 from pg_proc p where p.oid = f::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""']) then
      raise exception '0001c: % must be security definer with search_path = ''''', f;
    end if;
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0001c: a client may execute %', f;
    end if;
  end loop;
  if not has_function_privilege('service_role', 'public.member_deactivate(uuid, uuid, timestamptz, uuid)', 'execute') then
    raise exception '0001c: the server cannot deactivate members';
  end if;
end $$;

commit;
