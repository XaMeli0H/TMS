-- 0049: broker credit and rating, customer stats, permit expiry, notifications.
-- Design: docs/superpowers/specs/2026-12-04-brokers-notifications-design.md
-- Plan:   docs/superpowers/plans/2026-12-04-brokers-notifications.md
--
--   1. customers: credit_status, factoring_status, credit_limit_cents, rating.
--   2. customer_stats: 90 days and all time for one customer.
--   3. load_documents.expires_on (permits only) and load_document_set_expiry.
--   4. notifications, the inbox view, mark read.
--   5. Personal push settings: push_subscriptions, notification_settings.
--   6. The sweep's claim: notification_runs, claim_notification_sweep, notification_run_done.
--   7. Self-test.
--
-- Existing rows are not rewritten (the new customer columns have defaults or
-- are null). Apply before the app is deployed; schedule the sweep
-- (supabase/cloud/schedule-notifications.sql) after the app is live.

-- ── 1. customers ──────────────────────────────────────────────────────────

alter table public.customers
  add column credit_status text not null default 'unknown'
    check (credit_status in ('unknown', 'approved', 'pending', 'declined')),
  add column factoring_status text not null default 'unknown'
    check (factoring_status in ('unknown', 'approved', 'pending', 'declined')),
  add column credit_limit_cents bigint check (credit_limit_cents between 0 and 100000000000),
  add column rating smallint check (rating between 1 and 5);

-- Clients write customers directly under the 0006 policies (customers edit);
-- the column grants name the new fields too.
grant insert (credit_status, factoring_status, credit_limit_cents, rating) on table public.customers to authenticated;
grant update (credit_status, factoring_status, credit_limit_cents, rating) on table public.customers to authenticated;

-- ── 2. customer_stats ─────────────────────────────────────────────────────
-- Delivered, not cancelled loads of one customer, counted as the reports count
-- them in report_loads (the load's charges; pending charges live elsewhere until
-- approved), loaded and empty miles in tenths. report_loads itself needs the
-- reports right and a short period, so this reads the loads directly. '90d' is the last 90 days of the room's calendar, 'all' every load
-- since 2000. Days to pay and the open amount come from invoices. Readers with
-- customers view or loads view (the load form warns with the open amount).

create or replace function public.customer_stats(p_org uuid, p_customer uuid)
returns table (
  period text,
  loads int,
  gross_cents bigint,
  loaded_tenths bigint,
  all_tenths bigint,
  avg_days_to_pay numeric,
  open_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date;
begin
  if public.verified_uid() is null or p_org is null
     or not (p_org in (select public.module_org_ids('customers')) or p_org in (select public.module_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.customers c where c.organization_id = p_org and c.id = p_customer) then
    raise exception 'not_found';
  end if;
  select (pg_catalog.now() at time zone o.timezone)::date into v_today from public.organizations o where o.id = p_org;

  return query
    with p (period, d_from) as (values ('90d', v_today - 89), ('all', date '2000-01-01')),
    r as (
      select p.period, coalesce(ch.total_cents, 0)::bigint as total_cents,
             (coalesce(l.loaded_mi, 0) * 10)::bigint as loaded_tenths, (coalesce(l.empty_mi, 0) * 10)::bigint as empty_tenths
        from p
        join public.organizations o on o.id = p_org
        join public.loads l
          on l.organization_id = p_org and l.customer_id = p_customer
         and l.status = 'delivered' and l.archived_at is null
         and l.delivered_at >= (p.d_from::timestamp at time zone o.timezone)
        left join lateral (
          select pg_catalog.sum(x.amount_cents) as total_cents
            from public.load_charges x
           where x.organization_id = p_org and x.load_id = l.id
        ) ch on true
    ),
    inv as (
      select i.status, i.issued_on, i.paid_on, i.total_cents
        from public.invoices i
        join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
       where i.organization_id = p_org and l.customer_id = p_customer and i.status <> 'void'
    )
    select p.period,
           (select pg_catalog.count(*)::int from r where r.period = p.period),
           (select coalesce(pg_catalog.sum(r.total_cents), 0)::bigint from r where r.period = p.period),
           (select coalesce(pg_catalog.sum(r.loaded_tenths), 0)::bigint from r where r.period = p.period),
           (select coalesce(pg_catalog.sum(r.loaded_tenths + r.empty_tenths), 0)::bigint from r where r.period = p.period),
           (select pg_catalog.round(pg_catalog.avg(inv.paid_on - inv.issued_on), 1) from inv
             where inv.status = 'paid' and inv.issued_on >= p.d_from),
           (select coalesce(pg_catalog.sum(inv.total_cents), 0)::bigint from inv where inv.status = 'issued')
      from p
     order by p.period = 'all';
end;
$$;

revoke all on function public.customer_stats(uuid, uuid) from public, anon;
grant execute on function public.customer_stats(uuid, uuid) to authenticated;

-- ── 2b. The load form's customer picker carries the risk fields ──────────
-- Copied from 0008 (its latest version) with five more columns, so the form
-- can warn under the field (customerRisk) without a customers right. The
-- return type changes, so the function is dropped and created again.
drop function public.search_load_customers(uuid, text);

create function public.search_load_customers(p_org uuid, p_q text)
returns table (id uuid, name text, mc_number text, status text,
               credit_status text, factoring_status text, rating smallint, credit_limit_cents bigint, open_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_like text := '%' || public.load_like_literal(p_q) || '%';
  v_digits text := pg_catalog.regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.mc_number, c.status,
           c.credit_status, c.factoring_status, c.rating, c.credit_limit_cents,
           (select coalesce(pg_catalog.sum(i.total_cents), 0)::bigint
              from public.invoices i
              join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
             where i.organization_id = p_org and l.customer_id = c.id and i.status = 'issued')
      from public.customers c
     where c.organization_id = p_org and c.archived_at is null and c.status <> 'do_not_use'
       and (c.name ilike v_like escape '\' or (v_digits <> '' and c.mc_number like v_digits || '%'))
     order by c.name, c.id
     limit 20;
end;
$$;

revoke all on function public.search_load_customers(uuid, text) from public, anon, authenticated;
grant execute on function public.search_load_customers(uuid, text) to authenticated;

-- ── 3. Permit expiry ──────────────────────────────────────────────────────

alter table public.load_documents
  add column expires_on date,
  add constraint load_documents_expiry_permit_only check (expires_on is null or kind = 'permit');

-- Sets or clears the expiry of a live permit. Loads edit. The caller writes
-- the audit event ('load', 'update').
create or replace function public.load_document_set_expiry(p_org uuid, p_document_id uuid, p_expires_on date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.edit_org_ids('loads'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select d.kind into v_kind
    from public.load_documents d
   where d.organization_id = p_org and d.id = p_document_id and d.archived_at is null
   for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_kind <> 'permit' then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  update public.load_documents set expires_on = p_expires_on
   where organization_id = p_org and id = p_document_id;
end;
$$;

revoke all on function public.load_document_set_expiry(uuid, uuid, date) from public, anon;
grant execute on function public.load_document_set_expiry(uuid, uuid, date) to authenticated;

-- ── 4. notifications ──────────────────────────────────────────────────────
-- One row per member, room and condition (dedupe_key). Written only by the
-- server (service role: notifyNow and the sweep). `module` is the right that
-- lets the member read the row; `audience` 'dispatcher' also needs the member
-- to be the load's dispatcher now (or, for a load without one, to have
-- dispatch edit). src/lib/notifications/kinds.ts states the same kinds.

-- no client access: rows are written by the server; members read their own through notification_inbox
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('appointment_soon', 'late_risk', 'rate_con_missing', 'pod_missing', 'papers_complete',
                                     'pending_charge_added', 'pending_charge_waiting', 'driver_available', 'file_expiring')),
  module text not null check (module in ('loads', 'dispatch', 'accounting', 'safety')),
  audience text not null check (audience in ('dispatcher', 'module')),
  entity_type text not null check (entity_type in ('load', 'company_file', 'compliance_item', 'driver', 'load_document')),
  entity_id uuid not null,
  load_id uuid,
  title text not null check (length(title) between 1 and 120),
  body text not null default '' check (length(body) <= 300),
  href text not null check (href ~ '^/[A-Za-z0-9/_?=&.%-]*$' and length(href) <= 300),
  dedupe_key text not null check (length(dedupe_key) between 1 and 200),
  due_at timestamptz not null,
  read_at timestamptz,
  pushed_at timestamptz,
  resolved_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notifications_key unique (organization_id, user_id, dedupe_key),
  constraint notifications_dispatcher_load check (audience = 'module' or load_id is not null)
);

create index notifications_inbox_idx on public.notifications (user_id, organization_id, due_at desc, id)
  where archived_at is null;
create index notifications_unpushed_idx on public.notifications (organization_id)
  where pushed_at is null and archived_at is null and resolved_at is null;

create trigger notifications_set_updated_at before update on public.notifications
  for each row execute function public.set_updated_at();
create trigger notifications_prevent_org_change before update on public.notifications
  for each row execute function public.prevent_org_change();

alter table public.notifications enable row level security;
create policy "notifications no client access" on public.notifications
  as restrictive for all to authenticated
  using (false) with check (false);

revoke all on table public.notifications from public, anon, authenticated;
grant all on table public.notifications to service_role;

-- May p_user read a row of p_org with this module and audience about p_load,
-- now? The check the inbox applies to every row, at every read.
create or replace function public.notification_visible(p_org uuid, p_user uuid, p_module text, p_audience text, p_load uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.organizations o
      join public.organization_members m on m.organization_id = o.id and m.user_id = p_user and m.is_active
     where o.id = p_org and o.archived_at is null and p_module = any (o.enabled_modules)
       and (m.is_owner or (m.module_access ->> 'admin') = 'edit' or (m.module_access ->> p_module) in ('view', 'edit'))
       and (p_audience = 'module'
            or exists (select 1 from public.loads l
                        where l.organization_id = p_org and l.id = p_load
                          and (l.dispatcher_member_id = m.id
                               or (l.dispatcher_member_id is null
                                   and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
                                        or (m.module_access ->> 'dispatch') = 'edit')))))
  );
$$;

revoke all on function public.notification_visible(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.notification_visible(uuid, uuid, text, text, uuid) to service_role;

-- The same check for the caller only. Postgres checks EXECUTE on a function
-- inside a view against the reader, not the view's owner, so the inbox needs
-- a function signed-in users may call; it takes no user, so nobody can probe
-- another member's rights.
create or replace function public.notification_visible_to_me(p_org uuid, p_module text, p_audience text, p_load uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.verified_uid() is not null
     and public.notification_visible(p_org, public.verified_uid(), p_module, p_audience, p_load);
$$;

revoke all on function public.notification_visible_to_me(uuid, text, text, uuid) from public, anon;
grant execute on function public.notification_visible_to_me(uuid, text, text, uuid) to authenticated;

-- The caller's own rows they may still read. Rows of every room: the app
-- filters by the active room.
create view public.notification_inbox with (security_invoker = false, security_barrier = true) as
select
  n.id,
  n.organization_id,
  n.kind,
  n.entity_type,
  n.entity_id,
  n.load_id,
  n.title,
  n.body,
  n.href,
  n.due_at,
  n.read_at,
  n.resolved_at,
  n.created_at
from public.notifications n
where n.user_id = public.verified_uid()
  and n.archived_at is null
  and public.notification_visible_to_me(n.organization_id, n.module, n.audience, n.load_id);

revoke all on table public.notification_inbox from public, anon;
grant select on table public.notification_inbox to authenticated;

-- Mark the caller's own rows read: some ids, or every open row of one room.
create or replace function public.notification_mark_read(p_ids uuid[])
returns int
language sql
security definer
set search_path = ''
as $$
  -- Only rows the inbox would show: a stale row (rights or room lost) stays untouched.
  with u as (
    update public.notifications n set read_at = pg_catalog.now()
     where n.user_id = public.verified_uid() and n.id = any (coalesce(p_ids, '{}')) and n.read_at is null
       and n.archived_at is null
       and public.notification_visible(n.organization_id, n.user_id, n.module, n.audience, n.load_id)
    returning 1
  )
  select pg_catalog.count(*)::int from u;
$$;

create or replace function public.notification_mark_all_read(p_org uuid)
returns int
language sql
security definer
set search_path = ''
as $$
  with u as (
    update public.notifications n set read_at = pg_catalog.now()
     where n.user_id = public.verified_uid() and n.organization_id = p_org
       and n.read_at is null and n.archived_at is null
       and public.notification_visible(n.organization_id, n.user_id, n.module, n.audience, n.load_id)
    returning 1
  )
  select pg_catalog.count(*)::int from u;
$$;

revoke all on function public.notification_mark_read(uuid[]) from public, anon;
revoke all on function public.notification_mark_all_read(uuid) from public, anon;
grant execute on function public.notification_mark_read(uuid[]) to authenticated;
grant execute on function public.notification_mark_all_read(uuid) to authenticated;

-- ── 5. Personal push settings ─────────────────────────────────────────────
-- Personal, like the theme: keyed by the user, not by a room (a device gets
-- the notices of every room its user belongs to). No audit.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 1 and 200),
  auth text not null check (length(auth) between 1 and 100),
  user_agent text check (length(user_agent) <= 300),
  last_ok_at timestamptz,
  failed_count int not null default 0 check (failed_count >= 0),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_key unique (endpoint)
);

create table public.notification_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  muted_kinds text[] not null default '{}',
  push_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_settings_user_key unique (user_id)
);

create trigger push_subscriptions_set_updated_at before update on public.push_subscriptions
  for each row execute function public.set_updated_at();
create trigger notification_settings_set_updated_at before update on public.notification_settings
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;
alter table public.notification_settings enable row level security;

create policy "push_subscriptions own" on public.push_subscriptions
  for select to authenticated using (user_id = public.verified_uid());
create policy "notification_settings own" on public.notification_settings
  for select to authenticated using (user_id = public.verified_uid());

revoke all on table public.push_subscriptions, public.notification_settings from public, anon, authenticated;
grant select (id, endpoint, user_agent, last_ok_at, archived_at, created_at) on table public.push_subscriptions to authenticated;
grant select on table public.notification_settings to authenticated;
grant all on table public.push_subscriptions, public.notification_settings to service_role;

-- Save this device's subscription for the caller (a known endpoint moves to the caller).
create or replace function public.push_subscription_save(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.verified_uid();
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, nullif(pg_catalog.left(coalesce(p_user_agent, ''), 300), ''))
  on conflict (endpoint) do update
    set user_id = v_uid, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent,
        failed_count = 0, archived_at = null;
  insert into public.notification_settings (user_id, push_enabled) values (v_uid, true)
  on conflict (user_id) do update set push_enabled = true;
end;
$$;

create or replace function public.push_subscription_remove(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.push_subscriptions set archived_at = pg_catalog.now()
   where user_id = public.verified_uid() and endpoint = p_endpoint and archived_at is null;
$$;

-- The caller's switches: which kinds are off, and push on or off.
create or replace function public.notification_settings_save(p_muted_kinds text[], p_push_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.verified_uid();
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if exists (select 1 from pg_catalog.unnest(coalesce(p_muted_kinds, '{}')) k
              where k not in ('appointment_soon', 'late_risk', 'rate_con_missing', 'pod_missing', 'papers_complete',
                              'pending_charge_added', 'pending_charge_waiting', 'driver_available', 'file_expiring')) then
    raise exception 'invalid_choice' using detail = 'kind';
  end if;
  insert into public.notification_settings (user_id, muted_kinds, push_enabled)
  values (v_uid, coalesce(p_muted_kinds, '{}'), coalesce(p_push_enabled, false))
  on conflict (user_id) do update set muted_kinds = excluded.muted_kinds, push_enabled = excluded.push_enabled;
end;
$$;

revoke all on function public.push_subscription_save(text, text, text, text) from public, anon;
revoke all on function public.push_subscription_remove(text) from public, anon;
revoke all on function public.notification_settings_save(text[], boolean) from public, anon;
grant execute on function public.push_subscription_save(text, text, text, text) to authenticated;
grant execute on function public.push_subscription_remove(text) to authenticated;
grant execute on function public.notification_settings_save(text[], boolean) to authenticated;

-- ── 6. The sweep's claim ──────────────────────────────────────────────────
-- One run per room at a time (55 s claim, like claim_telematics_sync). A room
-- without a finished run has never been swept: its first run is quiet.

-- no client access: the sweep's claim, service role only
create table public.notification_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  last_run_at timestamptz,
  claimed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_runs_org_key unique (organization_id)
);

create trigger notification_runs_set_updated_at before update on public.notification_runs
  for each row execute function public.set_updated_at();
create trigger notification_runs_prevent_org_change before update on public.notification_runs
  for each row execute function public.prevent_org_change();

alter table public.notification_runs enable row level security;
create policy "notification_runs no client access" on public.notification_runs
  as restrictive for all to authenticated
  using (false) with check (false);
revoke all on table public.notification_runs from public, anon, authenticated;
grant all on table public.notification_runs to service_role;

-- claimed: this caller holds the room for 55 s. first_run: no run has finished before.
create or replace function public.claim_notification_sweep(p_org uuid)
returns table (claimed boolean, first_run boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_last timestamptz;
  v_until timestamptz;
begin
  insert into public.notification_runs (organization_id) values (p_org)
  on conflict (organization_id) do nothing;
  select r.last_run_at, r.claimed_until into v_last, v_until
    from public.notification_runs r where r.organization_id = p_org for update;
  if v_until is not null and v_until > pg_catalog.now() then
    return query select false, v_last is null;
    return;
  end if;
  update public.notification_runs set claimed_until = pg_catalog.now() + interval '55 seconds'
   where organization_id = p_org;
  return query select true, v_last is null;
end;
$$;

create or replace function public.notification_run_done(p_org uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notification_runs set last_run_at = pg_catalog.now(), claimed_until = null
   where organization_id = p_org;
$$;

revoke all on function public.claim_notification_sweep(uuid) from public, anon, authenticated;
revoke all on function public.notification_run_done(uuid) from public, anon, authenticated;
grant execute on function public.claim_notification_sweep(uuid) to service_role;
grant execute on function public.notification_run_done(uuid) to service_role;

-- ── 7. Self-test ──────────────────────────────────────────────────────────
-- Rights only; behaviour is proven by scripts/qa-rls.cases.mjs.

do $$
declare
  t text;
begin
  foreach t in array array['public.notifications', 'public.notification_runs'] loop
    if has_table_privilege('authenticated', t, 'select') or has_table_privilege('anon', t, 'select') then
      raise exception '0049: a client may read %', t;
    end if;
  end loop;
  foreach t in array array['public.push_subscriptions', 'public.notification_settings', 'public.notification_runs', 'public.notifications'] loop
    if has_table_privilege('authenticated', t, 'insert') or has_table_privilege('authenticated', t, 'update')
       or has_table_privilege('authenticated', t, 'delete') then
      raise exception '0049: a client may write %', t;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.push_subscriptions', 'auth', 'select')
     or has_column_privilege('authenticated', 'public.push_subscriptions', 'p256dh', 'select') then
    raise exception '0049: a client may read push keys';
  end if;
  foreach t in array array['public.claim_notification_sweep(uuid)', 'public.notification_run_done(uuid)',
                           'public.notification_visible(uuid, uuid, text, text, uuid)'] loop
    if has_function_privilege('authenticated', t, 'execute') or has_function_privilege('anon', t, 'execute') then
      raise exception '0049: a client may execute %', t;
    end if;
  end loop;
end;
$$;
