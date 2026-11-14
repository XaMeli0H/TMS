-- 0001b. Sign-in limiter: failed attempts per email+IP and per IP.
--
-- signIn runs on the Next server, so Auth's own per-IP limit keys on the
-- server's address and becomes one shared bucket. The server therefore counts
-- attempts itself (src/lib/platform/login-limit.ts): 8 per email+IP pair and
-- 40 per IP within 15 minutes, reserved atomically before Auth is asked; a
-- successful sign-in clears its pair. The IP is the client's IPv4 address or
-- its IPv6 /64 prefix.
--
-- Only the service key touches any of this. RLS is on with no policies,
-- authenticated and anon get no privilege on the table or the functions. The
-- email is stored only as a SHA-256 of its lower-cased form.

begin;

-- no client access: sign-in limiter, service role only. No organization_id:
-- sign-in happens before any room exists, so the row belongs to no room.
create table public.login_attempts (
  id uuid primary key default gen_random_uuid(),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  ip text not null check (length(ip) between 1 and 64),
  created_at timestamptz not null default now()
);

create index login_attempts_ip_created_idx on public.login_attempts (ip, created_at);
create index login_attempts_pair_created_idx on public.login_attempts (email_hash, ip, created_at);
create index login_attempts_created_idx on public.login_attempts (created_at);

alter table public.login_attempts enable row level security;

revoke all on table public.login_attempts from public, anon, authenticated;
grant select, insert, delete on table public.login_attempts to service_role;

-- Reserve-then-release (one atomic step per attempt, called before Auth):
-- under transaction-scoped advisory locks, taken for the IP key and then for
-- the pair key (always in that order, so two calls cannot deadlock), count the
-- attempts in the window and either refuse ('ip' or 'pair') or insert a row for
-- this attempt and return its id. Concurrent calls for the same IP or pair wait
-- for each other, so a burst cannot all read a count below the limit.
-- After Auth answers, the server keeps the row as the recorded failure (wrong
-- credentials), deletes the pair's rows (success), or releases this row by id
-- (outage, Auth's own 429, an exception), so an outage burns nobody's attempts.
-- Window and limits come from the app (src/lib/platform/login-limit.ts).
create or replace function public.login_attempt_reserve(
  p_email_hash text, p_ip text, p_since timestamptz, p_pair_limit int, p_ip_limit int
)
returns table (attempt_id uuid, refused text) language plpgsql volatile security invoker set search_path = public as $$
declare
  v_ip_count bigint;
  v_pair_count bigint;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('login-ip:' || p_ip, 0));
  perform pg_advisory_xact_lock(hashtextextended('login-pair:' || p_email_hash || ':' || p_ip, 0));

  delete from public.login_attempts where created_at < now() - interval '1 day';

  select count(*), count(*) filter (where email_hash = p_email_hash)
    into v_ip_count, v_pair_count
    from public.login_attempts
   where ip = p_ip and created_at >= p_since;

  if v_ip_count >= p_ip_limit then
    return query select null::uuid, 'ip'::text;
    return;
  end if;
  if v_pair_count >= p_pair_limit then
    return query select null::uuid, 'pair'::text;
    return;
  end if;

  insert into public.login_attempts (email_hash, ip) values (p_email_hash, p_ip) returning id into v_id;
  return query select v_id, null::text;
end;
$$;

-- Gives back a reservation whose attempt never reached a credential check.
create or replace function public.login_attempt_release(p_attempt_id uuid)
returns void language sql volatile security invoker set search_path = public as $$
  delete from public.login_attempts where id = p_attempt_id;
$$;

-- A successful sign-in forgets the pair's attempts, its own reservation included
-- (the IP's other pairs stay counted).
create or replace function public.login_failures_clear(p_email_hash text, p_ip text)
returns void language sql volatile security invoker set search_path = public as $$
  delete from public.login_attempts where email_hash = p_email_hash and ip = p_ip;
$$;

revoke all on function public.login_attempt_reserve(text, text, timestamptz, int, int) from public, anon, authenticated;
revoke all on function public.login_attempt_release(uuid) from public, anon, authenticated;
revoke all on function public.login_failures_clear(text, text) from public, anon, authenticated;
grant execute on function public.login_attempt_reserve(text, text, timestamptz, int, int) to service_role;
grant execute on function public.login_attempt_release(uuid) to service_role;
grant execute on function public.login_failures_clear(text, text) to service_role;

-- Self-test: clients have nothing here.
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.login_attempts', 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0001b: % has a privilege on login_attempts', r;
    end if;
    if has_function_privilege(r, 'public.login_attempt_reserve(text, text, timestamptz, int, int)', 'execute')
       or has_function_privilege(r, 'public.login_attempt_release(uuid)', 'execute')
       or has_function_privilege(r, 'public.login_failures_clear(text, text)', 'execute') then
      raise exception '0001b: % may execute a limiter function', r;
    end if;
  end loop;
end $$;

commit;
