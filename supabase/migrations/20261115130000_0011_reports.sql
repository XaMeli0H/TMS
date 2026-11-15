-- 0011. Reports, first version (Phase 6, docs/superpowers/specs/2026-11-15-phase-6-reports-design.md):
-- three read functions over the room's delivered loads that the Reports
-- screen (src/app/(app)/reports/) shows, and the indexes they read by.
--
-- What a period counts: a load of room p_org that is delivered, not archived,
-- whose delivered_at falls on a day from p_from to p_to (both inclusive) in
-- the room's time zone (organizations.timezone). The days become instants
-- here: [p_from 00:00, p_to + 1 00:00) in that zone, the same half-open range
-- the loads list's date filters use (src/lib/masterdata/list.ts planList). A
-- reversed range is read the right way round; a range longer than 400 days is
-- refused. Cancelled and archived loads are not loads of the period;
-- report_summary counts the cancelled ones with charges (a truck order not
-- used, TONU) on a separate line, by their cancelled_at day.
--
-- Numbers: money in integer cents (sums of load_charges.amount_cents), miles
-- in integer tenths (numeric(10,1) * 10). No ratio is computed here: the
-- screen divides these integers (src/lib/reports/metrics.ts), so the numbers
-- never drift.
--
-- On time: the arrival at the load's last delivery stop (by sequence) is at
-- or before the end of its appointment window. A load whose last delivery has
-- no arrival time or no window end is in neither part of the share
-- (on_time_known counts the loads that are).
--
-- Rights: owner-rights functions, each checking inside that the caller may
-- view reports in p_org (module_org_ids('reports'): an active member with the
-- right and the module switched on, or a platform admin); otherwise
-- 'forbidden' (42501), like load_filter_customers. No loads right is needed:
-- the reports right alone shows these sums (the design's decision 5).
--
-- Codes (P0001 unless stated, the code as the message): forbidden (42501),
-- period_invalid (a date missing), period_too_long (over 400 days),
-- invalid_choice (an unknown breakdown or bucket).

begin;

-- ── 1. Indexes ─────────────────────────────────────────────────────────────

-- A room's delivered loads by delivery time (the period's loads) and its
-- cancelled loads by cancellation time (the cancelled-with-charges line).
create index loads_organization_id_delivered_at_idx on public.loads (organization_id, delivered_at)
  where status = 'delivered' and archived_at is null;
create index loads_organization_id_cancelled_at_idx on public.loads (organization_id, cancelled_at)
  where status = 'cancelled' and archived_at is null;

-- ── 2. Functions ───────────────────────────────────────────────────────────

-- The period of the three functions: the right check, the dates the right way
-- round, and the instants that bound them in the room's zone. Not callable by
-- clients.
create or replace function public.report_period(p_org uuid, p_from date, p_to date,
  out o_from timestamptz, out o_to timestamptz, out o_first date, out o_last date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz text;
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.module_org_ids('reports'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null then
    raise exception 'period_invalid';
  end if;
  o_first := least(p_from, p_to);
  o_last := greatest(p_from, p_to);
  if o_last - o_first + 1 > 400 then
    raise exception 'period_too_long';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  o_from := o_first::timestamp at time zone v_tz;
  o_to := (o_last + 1)::timestamp at time zone v_tz;
end;
$$;

-- One row per load of the period (see the head of this file) with what the
-- report functions add up. Not callable by clients.
create or replace function public.report_loads(p_org uuid, p_from date, p_to date)
returns table (
  load_id uuid,
  delivered_on date,
  customer_id uuid,
  driver_id uuid,
  truck_id uuid,
  dispatcher_member_id uuid,
  total_cents bigint,
  linehaul_cents bigint,
  loaded_tenths bigint,
  empty_tenths bigint,
  on_time boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id,
    (l.delivered_at at time zone o.timezone)::date,
    l.customer_id,
    l.driver_id,
    l.truck_id,
    l.dispatcher_member_id,
    coalesce(ch.total_cents, 0)::bigint,
    coalesce(ch.linehaul_cents, 0)::bigint,
    (l.loaded_mi * 10)::bigint,
    (l.empty_mi * 10)::bigint,
    case when ld.arrived_at is null or ld.appointment_end is null then null else ld.arrived_at <= ld.appointment_end end
  from public.report_period(p_org, p_from, p_to) b
  join public.organizations o on o.id = p_org
  join public.loads l
    on l.organization_id = p_org
   and l.status = 'delivered'
   and l.archived_at is null
   and l.delivered_at >= b.o_from
   and l.delivered_at < b.o_to
  left join lateral (
    select pg_catalog.sum(x.amount_cents) as total_cents,
           pg_catalog.sum(x.amount_cents) filter (where x.kind = 'linehaul') as linehaul_cents
      from public.load_charges x
     where x.organization_id = p_org and x.load_id = l.id
  ) ch on true
  left join lateral (
    select s.arrived_at, s.appointment_end
      from public.load_stops s
     where s.organization_id = p_org and s.load_id = l.id and s.stop_type = 'delivery'
     order by s.sequence desc
     limit 1
  ) ld on true;
$$;

-- The headline numbers of a period, one row:
--   loads, revenue_cents (every charge), linehaul_cents;
--   loaded_tenths: loaded miles of the loads that have them;
--   miles_loads, miles_revenue_cents: how many loads have loaded miles above
--     zero, and their revenue (revenue per loaded mile divides it by
--     loaded_tenths);
--   empty_tenths, empty_base_loaded_tenths, empty_known: empty and loaded
--     miles of the loads that have both, and how many such loads there are
--     (the empty share is empty / (loaded + empty));
--   on_time, on_time_known: see the head of this file;
--   cancelled_loads, cancelled_cents: cancelled, not archived loads with
--     charges above zero whose cancelled_at falls in the period.
create or replace function public.report_summary(p_org uuid, p_from date, p_to date)
returns table (
  loads int,
  revenue_cents bigint,
  linehaul_cents bigint,
  loaded_tenths bigint,
  miles_loads int,
  miles_revenue_cents bigint,
  empty_tenths bigint,
  empty_base_loaded_tenths bigint,
  empty_known int,
  on_time int,
  on_time_known int,
  cancelled_loads int,
  cancelled_cents bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with r as (
    select * from public.report_loads(p_org, p_from, p_to)
  ), c as (
    select l.id, (select pg_catalog.sum(x.amount_cents) from public.load_charges x where x.organization_id = p_org and x.load_id = l.id) as cents
      from public.report_period(p_org, p_from, p_to) b
      join public.loads l
        on l.organization_id = p_org
       and l.status = 'cancelled'
       and l.archived_at is null
       and l.cancelled_at >= b.o_from
       and l.cancelled_at < b.o_to
  )
  select
    (select pg_catalog.count(*) from r)::int,
    (select coalesce(pg_catalog.sum(r.total_cents), 0) from r)::bigint,
    (select coalesce(pg_catalog.sum(r.linehaul_cents), 0) from r)::bigint,
    (select coalesce(pg_catalog.sum(r.loaded_tenths), 0) from r)::bigint,
    (select pg_catalog.count(*) from r where r.loaded_tenths > 0)::int,
    (select coalesce(pg_catalog.sum(r.total_cents), 0) from r where r.loaded_tenths > 0)::bigint,
    (select coalesce(pg_catalog.sum(r.empty_tenths), 0) from r where r.loaded_tenths is not null and r.empty_tenths is not null)::bigint,
    (select coalesce(pg_catalog.sum(r.loaded_tenths), 0) from r where r.loaded_tenths is not null and r.empty_tenths is not null)::bigint,
    (select pg_catalog.count(*) from r where r.loaded_tenths is not null and r.empty_tenths is not null)::int,
    (select pg_catalog.count(*) from r where r.on_time)::int,
    (select pg_catalog.count(*) from r where r.on_time is not null)::int,
    (select pg_catalog.count(*) from c where c.cents > 0)::int,
    (select coalesce(pg_catalog.sum(c.cents), 0) from c where c.cents > 0)::bigint;
$$;

-- The period's loads by customer, driver, dispatcher or truck (p_by), one row
-- per value: key (null for loads without a driver, dispatcher or truck), its
-- name (customer name; driver's first and last name; the member's profile
-- name, else title, as the loads form names members; truck unit; null when
-- the key is null or the member has neither), inactive (true only for a
-- dispatcher whose membership is deactivated since: the screen marks the row
-- and its loads link still finds the loads), and the sums of report_summary's meaning. Archived customers, drivers and
-- trucks still have their rows: they delivered in the period.
create or replace function public.report_breakdown(p_org uuid, p_from date, p_to date, p_by text)
returns table (
  key uuid,
  name text,
  inactive boolean,
  loads int,
  revenue_cents bigint,
  loaded_tenths bigint,
  miles_revenue_cents bigint,
  on_time int,
  on_time_known int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- The right first: a caller without it learns nothing, not even the choices.
  perform public.report_period(p_org, p_from, p_to);
  if p_by is null or p_by not in ('customer', 'driver', 'dispatcher', 'truck') then
    raise exception 'invalid_choice' using detail = 'by';
  end if;
  return query
    with r as (
      select x.*,
             case p_by when 'customer' then x.customer_id when 'driver' then x.driver_id
                       when 'dispatcher' then x.dispatcher_member_id else x.truck_id end as k
        from public.report_loads(p_org, p_from, p_to) x
    ), g as (
      select r.k,
             pg_catalog.count(*)::int as loads,
             coalesce(pg_catalog.sum(r.total_cents), 0)::bigint as revenue_cents,
             coalesce(pg_catalog.sum(r.loaded_tenths), 0)::bigint as loaded_tenths,
             coalesce(pg_catalog.sum(r.total_cents) filter (where r.loaded_tenths > 0), 0)::bigint as miles_revenue_cents,
             (pg_catalog.count(*) filter (where r.on_time))::int as on_time,
             (pg_catalog.count(*) filter (where r.on_time is not null))::int as on_time_known
        from r
       group by r.k
    )
    select g.k,
           case p_by
             when 'customer' then (select c.name from public.customers c where c.organization_id = p_org and c.id = g.k)
             when 'driver' then (select d.first_name || ' ' || d.last_name from public.drivers d where d.organization_id = p_org and d.id = g.k)
             when 'dispatcher' then (select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), nullif(pg_catalog.btrim(m.title), ''))
                                       from public.organization_members m
                                       left join public.profiles p on p.id = m.user_id
                                      where m.organization_id = p_org and m.id = g.k)
             else (select t.unit_number from public.trucks t where t.organization_id = p_org and t.id = g.k)
           end,
           (p_by = 'dispatcher' and g.k is not null
            and exists (select 1 from public.organization_members m where m.organization_id = p_org and m.id = g.k and not m.is_active)),
           g.loads, g.revenue_cents, g.loaded_tenths, g.miles_revenue_cents, g.on_time, g.on_time_known
      from g
     order by g.revenue_cents desc, g.k nulls last;
end;
$$;

-- The period's loads and revenue by day or by week (p_bucket; a week starts
-- on Monday), one row per bucket that has loads, by its first day. The
-- screen fills the empty buckets (src/lib/reports/period.ts trendBuckets).
create or replace function public.report_trend(p_org uuid, p_from date, p_to date, p_bucket text)
returns table (bucket_start date, loads int, revenue_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.report_period(p_org, p_from, p_to);
  if p_bucket is null or p_bucket not in ('day', 'week') then
    raise exception 'invalid_choice' using detail = 'bucket';
  end if;
  return query
    select b.d, pg_catalog.count(*)::int, coalesce(pg_catalog.sum(b.total_cents), 0)::bigint
      from (
        select case when p_bucket = 'day' then r.delivered_on else pg_catalog.date_trunc('week', r.delivered_on::timestamp)::date end as d,
               r.total_cents
          from public.report_loads(p_org, p_from, p_to) r
      ) b
     group by b.d
     order by b.d;
end;
$$;

revoke all on function public.report_period(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_loads(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_summary(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_breakdown(uuid, date, date, text) from public, anon, authenticated;
revoke all on function public.report_trend(uuid, date, date, text) from public, anon, authenticated;
grant execute on function public.report_summary(uuid, date, date) to authenticated;
grant execute on function public.report_breakdown(uuid, date, date, text) to authenticated;
grant execute on function public.report_trend(uuid, date, date, text) to authenticated;

-- ── 3. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  v_failed boolean;
begin
  foreach t in array array['public.report_summary(uuid, date, date)', 'public.report_breakdown(uuid, date, date, text)', 'public.report_trend(uuid, date, date, text)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0011: wrong execute grants on %', t;
    end if;
  end loop;
  foreach t in array array['public.report_period(uuid, date, date)', 'public.report_loads(uuid, date, date)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0011: a client may execute %', t;
    end if;
  end loop;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('report_period', 'report_loads', 'report_summary', 'report_breakdown', 'report_trend')
       and not (p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0011: a report function is not security definer with search_path = ''''';
  end if;
  -- One signature each (a stale overload would keep old grants).
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
       and p.proname in ('report_period', 'report_loads', 'report_summary', 'report_breakdown', 'report_trend')) <> 5 then
    raise exception '0011: a report function has more than one signature';
  end if;
  -- Without a signed-in caller every function refuses (forbidden), whatever the room.
  foreach t in array array[
    $q$select * from public.report_summary(gen_random_uuid(), '2030-01-01', '2030-01-31')$q$,
    $q$select * from public.report_breakdown(gen_random_uuid(), '2030-01-01', '2030-01-31', 'customer')$q$,
    $q$select * from public.report_trend(gen_random_uuid(), '2030-01-01', '2030-01-31', 'week')$q$] loop
    begin
      v_failed := false;
      execute t;
    exception when insufficient_privilege then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0011: answered without a caller: %', t;
    end if;
  end loop;
end $$;

commit;
