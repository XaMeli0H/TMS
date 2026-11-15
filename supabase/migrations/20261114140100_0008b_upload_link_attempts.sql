-- 0008b. Driver upload link limiter: requests per link and per IP (Phase 4, task 5).
--
-- The driver's page /u/<token> and its routes /api/u/<token>/… run without a
-- session. Each request (a page view, a start, a confirm) is counted before
-- the token is looked up, the same way the sign-in limiter counts attempts
-- (migration 0001b, src/lib/platform/login-limit.ts): per link key and per IP
-- within a window, reserved atomically under advisory locks. The app sets the
-- window and limits (src/lib/documents/upload-limit.ts). A request that is
-- taken counts whatever its outcome (a dead token, a bad body); nothing is
-- given back. A request the limiter refuses is not recorded, so a client that
-- keeps hammering does not push its own window further out.
--
-- The link key is a SHA-256 of a fixed prefix and the token's text as the
-- request carried it (well formed or not), so it is neither the token nor the
-- link's token_hash, and an unknown token is limited exactly like a live one.
-- The IP is the client's IPv4 address or its IPv6 /64 prefix (clientIp).
--
-- Only the service key touches any of this. RLS is on with no policies;
-- authenticated and anon get no privilege on the table or the function.

begin;

-- no client access: driver upload link limiter, service role only. No organization_id:
-- the request is counted before the token is looked up, so the row belongs to no room.
create table public.upload_link_attempts (
  id uuid primary key default gen_random_uuid(),
  link_key text not null check (link_key ~ '^[0-9a-f]{64}$'),
  ip text not null check (length(ip) between 1 and 64),
  created_at timestamptz not null default now()
);

create index upload_link_attempts_ip_created_idx on public.upload_link_attempts (ip, created_at);
create index upload_link_attempts_link_created_idx on public.upload_link_attempts (link_key, created_at);
create index upload_link_attempts_created_idx on public.upload_link_attempts (created_at);

alter table public.upload_link_attempts enable row level security;

revoke all on table public.upload_link_attempts from public, anon, authenticated;
grant select, insert, delete on table public.upload_link_attempts to service_role;

-- Counts this request or refuses it: under transaction-scoped advisory locks,
-- taken for the IP and then for the link key (always in that order, so two
-- calls cannot deadlock), counts the requests in the window and either refuses
-- ('ip' or 'link') or records this one. Concurrent calls for the same IP or
-- link wait for each other, so a burst cannot all read a count below the limit.
-- Rows older than a day are dropped on the way.
create or replace function public.upload_link_attempt_reserve(
  p_link_key text, p_ip text, p_since timestamptz, p_link_limit int, p_ip_limit int
)
returns table (refused text) language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_ip_count bigint;
  v_link_count bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('upload-ip:' || p_ip, 0));
  perform pg_advisory_xact_lock(hashtextextended('upload-link:' || p_link_key, 0));

  delete from public.upload_link_attempts where created_at < now() - interval '1 day';

  select count(*) into v_ip_count from public.upload_link_attempts where ip = p_ip and created_at >= p_since;
  if v_ip_count >= p_ip_limit then
    return query select 'ip'::text;
    return;
  end if;
  select count(*) into v_link_count from public.upload_link_attempts where link_key = p_link_key and created_at >= p_since;
  if v_link_count >= p_link_limit then
    return query select 'link'::text;
    return;
  end if;

  insert into public.upload_link_attempts (link_key, ip) values (p_link_key, p_ip);
  return query select null::text;
end;
$$;

revoke all on function public.upload_link_attempt_reserve(text, text, timestamptz, int, int) from public, anon, authenticated;
grant execute on function public.upload_link_attempt_reserve(text, text, timestamptz, int, int) to service_role;

-- Self-test: clients have nothing here.
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.upload_link_attempts', 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0008b: % has a privilege on upload_link_attempts', r;
    end if;
    if has_function_privilege(r, 'public.upload_link_attempt_reserve(text, text, timestamptz, int, int)', 'execute') then
      raise exception '0008b: % may execute upload_link_attempt_reserve', r;
    end if;
  end loop;
end $$;

commit;
