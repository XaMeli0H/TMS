-- 0021. Self-service "Forgot password": its own limiter and the pending links.
--
-- What issuing a link does today (0001c, invite_issue): in ONE transaction it
-- locks the account down — a fresh random password nobody knows, a ban, every
-- session and one-time token gone, no other sign-in route — and stores the
-- link's hash on the account's claim. Admin actions ("Reset access", invites)
-- want exactly that. A public form must not: anyone who knows an address
-- could lock its owner out by asking for a link. So a request made on
-- /login/forgot changes NOTHING on the account:
--
--   * request (server, src/lib/platform/password-reset.ts): reserves a row
--     here under the limiter (3 per address and 10 per IP per hour, counted
--     separately from sign-in), and for an eligible account stores only the
--     sha256 of a new link token on that row (user_id, link_hash,
--     link_issued_at). The link goes to the account's own address.
--   * Continue on that link (password_reset_begin, below; a POST, so link
--     previews do nothing), within 1 hour: only the holder of the email can
--     get here. Under the invite flow's locks it re-checks the account and
--     then does what invite_issue does — the same lock-down, the account's
--     claim replaced with one carrying this very link hash, issued now — and
--     forgets every other pending self-service link of the account. From there
--     the link is an ordinary one-time link: Continue step 1 (invite_prepare)
--     no earlier than δ later, step 2 (invite_finish) δ after that, then the
--     bound session sets the password and enrols (0001c, unchanged). The δ
--     guarantees of 0001c therefore hold unchanged, counted from begin.
--
-- Not served (the request then stores no link and sends nothing; the page
-- answers the same either way): an address with no account, an address that
-- is not the account's current Auth email, a platform administrator (the
-- invite flow never locks a platform admin's account; scripts/
-- bootstrap-platform-admin.ts --reset-password is their way back), an account
-- with no active membership in a live room, an account whose claim is pending
-- (an admin's link is outstanding: the server re-sends an invite through the
-- invite flow instead where the room's own rules allow it), a claim that no
-- longer matches the account's email.
--
-- No organization_id: a request is made before any room is known, and most
-- rows belong to no account at all. Only the service key touches the table;
-- RLS is on with no policies; anon and authenticated get nothing. The email is
-- stored only as a SHA-256 of its lower-cased form (as in 0001b), a link only
-- as the SHA-256 of its token.

begin;

-- no client access: forgot-password limiter and pending self-service link
-- hashes, service role only. No organization_id: requests come before any room.
create table public.password_reset_requests (
  id uuid primary key default gen_random_uuid(),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  ip text not null check (length(ip) between 1 and 64),
  user_id uuid references auth.users (id) on delete cascade,
  -- sha256 (hex) of the self-service link token; null when none is pending.
  link_hash text unique check (link_hash ~ '^[0-9a-f]{64}$'),
  link_issued_at timestamptz,
  created_at timestamptz not null default now(),
  constraint password_reset_requests_link check (link_hash is null or (user_id is not null and link_issued_at is not null))
);

create index password_reset_requests_ip_created_idx on public.password_reset_requests (ip, created_at);
create index password_reset_requests_email_created_idx on public.password_reset_requests (email_hash, created_at);
create index password_reset_requests_user_idx on public.password_reset_requests (user_id) where user_id is not null;
create index password_reset_requests_created_idx on public.password_reset_requests (created_at);

alter table public.password_reset_requests enable row level security;

revoke all on table public.password_reset_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.password_reset_requests to service_role;

-- The limiter: under transaction-scoped advisory locks (the IP key, then the
-- email key: one order, no deadlock) count this IP's and this address's
-- requests since p_since and either refuse ('ip' or 'email') or insert this
-- request and return its id. A refused request writes nothing. Rows older than
-- a day go (every link has expired by then). Its own keys and table: it never
-- consumes or clears sign-in attempts (0001b).
create or replace function public.password_reset_reserve(
  p_email_hash text, p_ip text, p_since timestamptz, p_email_limit int, p_ip_limit int
)
returns table (request_id uuid, refused text) language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_ip_count bigint;
  v_email_count bigint;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('reset-ip:' || p_ip, 0));
  perform pg_advisory_xact_lock(hashtextextended('reset-email:' || p_email_hash, 0));

  delete from public.password_reset_requests where created_at < now() - interval '1 day';

  select count(*) into v_ip_count from public.password_reset_requests where ip = p_ip and created_at >= p_since;
  if v_ip_count >= p_ip_limit then
    return query select null::uuid, 'ip'::text;
    return;
  end if;
  select count(*) into v_email_count from public.password_reset_requests where email_hash = p_email_hash and created_at >= p_since;
  if v_email_count >= p_email_limit then
    return query select null::uuid, 'email'::text;
    return;
  end if;

  insert into public.password_reset_requests (email_hash, ip) values (p_email_hash, p_ip) returning id into v_id;
  return query select v_id, null::text;
end;
$$;

-- Continue on a self-service link. 'ok' (the account is now locked down and
-- the same token is an ordinary claim link issued now), 'invalid', 'expired'.
-- Lock order of 0001c: the auth.users row, then the claim, then memberships;
-- the request row is found without a lock first and re-read under the user's
-- lock. Every refusal changes nothing on the account.
create or replace function public.password_reset_begin(p_link_hash text, p_max_age_s integer)
returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  r public.password_reset_requests%rowtype;
  u auth.users%rowtype;
  c public.invite_claims%rowtype;
  v_user uuid;
  v_email text;
  v_room uuid;
begin
  if p_link_hash is null or p_link_hash !~ '^[0-9a-f]{64}$' or p_max_age_s is null or p_max_age_s <= 0 then
    return 'invalid';
  end if;
  select x.user_id into v_user from public.password_reset_requests x where x.link_hash = p_link_hash;
  if v_user is null then
    return 'invalid';
  end if;
  select * into u from auth.users x where x.id = v_user for update;
  if not found or u.deleted_at is not null or u.is_sso_user then
    return 'invalid';
  end if;
  select * into r from public.password_reset_requests x where x.link_hash = p_link_hash and x.user_id = v_user for update;
  if not found then
    return 'invalid';
  end if;
  if clock_timestamp() - r.link_issued_at > make_interval(secs => p_max_age_s) then
    update public.password_reset_requests x set link_hash = null, link_issued_at = null where x.id = r.id;
    return 'expired';
  end if;

  v_email := lower(u.email);
  -- The address the link was asked for is still the account's address.
  if v_email is null or encode(extensions.digest(convert_to(v_email, 'UTF8'), 'sha256'), 'hex') <> r.email_hash then
    return 'invalid';
  end if;
  -- Never a platform administrator's account (as invite_issue).
  if exists (select 1 from public.platform_admins pa where pa.user_id = u.id) then
    return 'invalid';
  end if;

  select * into c from public.invite_claims x where x.user_id = u.id for update;
  if not found then
    select * into c from public.invite_claims x where x.email = v_email for update;
  end if;
  -- A pending claim (an admin's link outstanding, or its Continue under way) is the admin's: leave it alone.
  if c.id is not null and c.enrolled_at is null then
    return 'invalid';
  end if;
  -- A claim on this email bound to another account, or this account's claim on another email.
  if c.id is not null and (c.user_id is distinct from u.id or c.email <> v_email) then
    return 'invalid';
  end if;
  if exists (select 1 from public.invite_claims x where x.email = v_email and x.id is distinct from c.id) then
    return 'invalid';
  end if;

  -- The room the claim belongs to: the current claim's room while the person
  -- is still an active member of it and it is live, else the first live room
  -- with an active membership. Read under a share lock (after the user and the
  -- claim), so a deactivation in flight is waited for.
  select m.organization_id into v_room
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.archived_at is null
   where m.user_id = u.id and m.is_active
   order by (m.organization_id = c.organization_id) desc nulls last, o.name, o.id
   limit 1
   for share of m;
  if v_room is null then
    return 'invalid';
  end if;

  -- From here exactly invite_issue: lock down, then the claim replaced, issued now.
  perform public.invite_random_password(u.id);
  perform public.invite_end_sessions(u.id);
  perform public.invite_strip_routes(u.id);
  update auth.users x set banned_until = now() + interval '100 years' where x.id = u.id;

  delete from public.invite_claims x where x.user_id = u.id or x.email = v_email or x.id = c.id;
  insert into public.invite_claims (email, user_id, organization_id, created_by, link_hash, link_issued_at)
  values (v_email, u.id, v_room, null, p_link_hash, clock_timestamp());

  -- This link is spent here, and every other pending self-service link of the account dies with it.
  update public.password_reset_requests x set link_hash = null, link_issued_at = null where x.user_id = u.id and x.link_hash is not null;
  return 'ok';
end;
$$;

revoke all on function public.password_reset_reserve(text, text, timestamptz, int, int) from public, anon, authenticated;
revoke all on function public.password_reset_begin(text, integer) from public, anon, authenticated;
grant execute on function public.password_reset_reserve(text, text, timestamptz, int, int) to service_role;
grant execute on function public.password_reset_begin(text, integer) to service_role;

-- Self-test: clients have nothing here; begin is a definer with an empty search_path.
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.password_reset_requests', 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0021: % has a privilege on password_reset_requests', r;
    end if;
    if has_function_privilege(r, 'public.password_reset_reserve(text, text, timestamptz, int, int)', 'execute')
       or has_function_privilege(r, 'public.password_reset_begin(text, integer)', 'execute') then
      raise exception '0021: % may execute a password reset function', r;
    end if;
  end loop;
  if not exists (select 1 from pg_proc p where p.oid = 'public.password_reset_begin(text, integer)'::regprocedure
                 and p.prosecdef and p.proconfig @> array['search_path=""']) then
    raise exception '0021: password_reset_begin must be security definer with search_path = ''''';
  end if;
  if not has_function_privilege('service_role', 'public.password_reset_begin(text, integer)', 'execute') then
    raise exception '0021: the server cannot begin a password reset';
  end if;
end $$;

commit;
