-- Migration 0028 (feat/decisions-money): four decisions of the owner,
-- confirmed on 2026-11-17. Applied on top of 0001–0024 on a database that
-- already holds data; no earlier migration is edited.
--
-- 1. Net by truck subtracts every truck expense and the repairs.
--    report_truck_costs gains other_cents (DEF, scale, parking and other,
--    live, by their day); fuel_cents stays fuel only and toll_cents tolls.
--    Its result columns change, so it is dropped and created again with the
--    same gate (report_period: reports view in the room, at most 400 days),
--    the same order (truck_id) and the same execute rights. The screen's net
--    (src/lib/reports/screen.ts withTruckCosts) is revenue − fuel − tolls −
--    other expenses − maintenance.
-- 2. "Empty miles" over every delivered load. report_summary keeps its
--    columns; their meaning is now: empty_tenths = the empty miles × 10 of
--    every delivered load of the period (a missing value as 0),
--    empty_base_loaded_tenths = the loaded miles × 10 of every one (equal to
--    loaded_tenths), empty_known = how many have their empty miles recorded.
--    The share is empty / (loaded + empty) (src/lib/reports/metrics.ts
--    emptyShareTenths); none when empty_known is 0.
-- 3. Rates per mile with a fraction of a cent: driver_pay_terms.loaded_rate_cents
--    and empty_rate_cents become loaded_rate_mills and empty_rate_mills, and
--    driver_settlement_lines.rate_cents becomes rate_mills: thousandths of a
--    dollar ($0.625 = 625), every existing value multiplied by 10 here (exact:
--    integers). The range checks move from 0..1000 cents to 0..10000 mills.
--    settlement_fill computes a mile line as round(miles × mills / 10): the
--    same value as round(miles × cents) for a whole-cent rate (mills = 10 ×
--    cents), so an old draft recalculated with its rate unchanged gets the
--    same cents; Postgres rounds a numeric half away from zero, which is half
--    up for these positive amounts, as the percent rule. calc.ts milesPay
--    states it on integers: floor((tenths × mills + 50) / 100);
--    scripts/qa-payroll-parity.ts compares them. Amounts of lines already
--    built are never touched. The updated_at triggers are off during the
--    conversion, so no open form turns stale and no settlement looks edited.
-- 4. "Weekly fuel-adjusted $ per loaded mile" takes only the fuel of the
--    trucks that delivered: stats_delivering_fuel gives, per week (from
--    Sunday, the room's zone, as stats_weekly), the live fuel expenses dated
--    in that week whose truck delivered at least one load in that week
--    (report_loads). Gate: stats_period (reports view, at most 53 weeks).
-- 5. A correction to 0024: the 5-year limit on an expense's day
--    (expense_date_too_old) applies to client writes only, as 0024's payroll
--    rules do; the service key's fixtures (qa-rls, with days in 2020) and
--    imports of older history are trusted. date_in_future still applies to
--    every writer.
--
-- On a database with data this migration changes what is shown: the Trucks
-- tab's Net (lower by every truck's DEF, scale, parking and other expenses),
-- the Empty miles share (now over every delivered load) and the fuel-adjusted
-- chart (higher wherever a truck that delivered nothing bought fuel). It
-- changes no stored amount. It fails, and changes nothing, if a rate check
-- of 0015 is not where 0015 put it.

begin;

-- ── 3. Rates per mile in mills ─────────────────────────────────────────────

alter table public.driver_pay_terms drop constraint driver_pay_terms_loaded_rate_cents_check;
alter table public.driver_pay_terms drop constraint driver_pay_terms_empty_rate_cents_check;
alter table public.driver_settlement_lines drop constraint driver_settlement_lines_rate_cents_check;

alter table public.driver_pay_terms rename column loaded_rate_cents to loaded_rate_mills;
alter table public.driver_pay_terms rename column empty_rate_cents to empty_rate_mills;
alter table public.driver_settlement_lines rename column rate_cents to rate_mills;

alter table public.driver_pay_terms disable trigger driver_pay_terms_set_updated_at;
alter table public.driver_settlement_lines disable trigger driver_settlement_lines_set_updated_at;

do $$
declare
  v_loaded bigint;
  v_empty bigint;
  v_lines bigint;
  v_amounts numeric;
  v_check bigint;
begin
  select coalesce(pg_catalog.sum(loaded_rate_mills), 0), coalesce(pg_catalog.sum(empty_rate_mills), 0) into v_loaded, v_empty from public.driver_pay_terms;
  select coalesce(pg_catalog.sum(rate_mills), 0), coalesce(pg_catalog.sum(amount_cents), 0) into v_lines, v_amounts from public.driver_settlement_lines;
  update public.driver_pay_terms
     set loaded_rate_mills = loaded_rate_mills * 10, empty_rate_mills = empty_rate_mills * 10
   where loaded_rate_mills is not null or empty_rate_mills is not null;
  update public.driver_settlement_lines set rate_mills = rate_mills * 10 where rate_mills is not null;
  select coalesce(pg_catalog.sum(loaded_rate_mills), 0) into v_check from public.driver_pay_terms;
  if v_check <> v_loaded * 10 then raise exception '0028: loaded rates were not converted exactly'; end if;
  select coalesce(pg_catalog.sum(empty_rate_mills), 0) into v_check from public.driver_pay_terms;
  if v_check <> v_empty * 10 then raise exception '0028: empty rates were not converted exactly'; end if;
  select coalesce(pg_catalog.sum(rate_mills), 0) into v_check from public.driver_settlement_lines;
  if v_check <> v_lines * 10 then raise exception '0028: line rates were not converted exactly'; end if;
  if (select coalesce(pg_catalog.sum(amount_cents), 0) from public.driver_settlement_lines) <> v_amounts then
    raise exception '0028: a line amount changed';
  end if;
end;
$$;

alter table public.driver_pay_terms enable trigger driver_pay_terms_set_updated_at;
alter table public.driver_settlement_lines enable trigger driver_settlement_lines_set_updated_at;

alter table public.driver_pay_terms add constraint driver_pay_terms_loaded_rate_mills_check check (loaded_rate_mills between 0 and 10000);
alter table public.driver_pay_terms add constraint driver_pay_terms_empty_rate_mills_check check (empty_rate_mills between 0 and 10000);
alter table public.driver_settlement_lines add constraint driver_settlement_lines_rate_mills_check check (rate_mills >= 0);

comment on column public.driver_pay_terms.loaded_rate_mills is 'Pay per loaded mile in mills (thousandths of a dollar: 625 = $0.625); 0..10000.';
comment on column public.driver_pay_terms.empty_rate_mills is 'Pay per empty mile in mills (thousandths of a dollar); null: empty miles are not paid.';
comment on column public.driver_settlement_lines.rate_mills is 'The rate per mile of a mile line, in mills (thousandths of a dollar), as it was when the line was built.';

-- The week's lines of a settlement (0015, section 6), with the mile lines in
-- mills: round(miles × mills / 10) cents, half up. The rest as 0015.
create or replace function public.settlement_fill(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s public.driver_settlements;
  t public.driver_pay_terms;
  r record;
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_seq int := 0;
  v_base bigint;
  v_amount bigint;
  v_loads int := 0;
  v_loaded numeric := 0;
  v_empty numeric := 0;
  v_lh bigint := 0;
  v_fsc bigint := 0;
  v_det bigint := 0;
  v_balance bigint;
  v_escrow bigint;
begin
  select * into s from public.driver_settlements x where x.id = p_id;
  select * into t from public.driver_pay_terms x where x.organization_id = s.organization_id and x.driver_id = s.driver_id;
  if not found then
    raise exception 'no_pay_terms';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = s.organization_id;
  v_from := (s.week_start::timestamp) at time zone v_tz;
  v_to := ((s.week_start + 7)::timestamp) at time zone v_tz;
  delete from public.driver_settlement_lines x where x.settlement_id = s.id;

  for r in
    select l.id, l.load_number, l.loaded_mi, l.empty_mi, l.delivered_at,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'linehaul'), 0)::bigint as linehaul,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'fuel_surcharge'), 0)::bigint as fsc,
           coalesce((select pg_catalog.sum(c.amount_cents) from public.load_charges c
                      where c.organization_id = l.organization_id and c.load_id = l.id and c.kind = 'detention'), 0)::bigint as det,
           (select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'pickup'
             order by st.sequence limit 1) as origin,
           (select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'delivery'
             order by st.sequence desc limit 1) as dest
      from public.loads l
     where l.organization_id = s.organization_id and l.driver_id = s.driver_id
       and l.status = 'delivered' and l.archived_at is null
       and l.delivered_at >= v_from and l.delivered_at < v_to
       and not exists (select 1 from public.driver_settlement_lines x where x.load_id = l.id and x.is_live)
     order by l.delivered_at, l.load_number, l.id
  loop
    v_loads := v_loads + 1;
    v_loaded := v_loaded + coalesce(r.loaded_mi, 0);
    v_empty := v_empty + coalesce(r.empty_mi, 0);
    v_lh := v_lh + r.linehaul;
    v_fsc := v_fsc + r.fsc;
    v_det := v_det + r.det;
    v_seq := v_seq + 1;
    if t.pay_method = 'per_mile' then
      v_amount := pg_catalog.round(coalesce(r.loaded_mi, 0) * t.loaded_rate_mills / 10)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_mills, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.loaded_rate_mills, v_amount);
    else
      v_base := r.linehaul + case when t.percent_includes_fuel then r.fsc else 0 end;
      v_amount := pg_catalog.round(v_base * t.pay_percent / 100)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.pay_percent, v_base, v_amount);
    end if;
    if t.empty_rate_mills is not null and coalesce(r.empty_mi, 0) > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_mills, amount_cents)
      values (s.organization_id, s.id, v_seq, 'empty_miles', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.empty_mi, t.empty_rate_mills, pg_catalog.round(r.empty_mi * t.empty_rate_mills / 10)::bigint);
    end if;
    if t.detention_share_pct > 0 and r.det > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'detention', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              t.detention_share_pct, r.det, pg_catalog.round(r.det * t.detention_share_pct / 100)::bigint);
    end if;
  end loop;

  if t.escrow_weekly_cents > 0 then
    v_balance := public.escrow_balance_of(s.organization_id, s.driver_id, s.id);
    v_escrow := case when t.escrow_target_cents is null then t.escrow_weekly_cents
                     else least(t.escrow_weekly_cents, greatest(t.escrow_target_cents - v_balance, 0)) end;
    if v_escrow > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'escrow', v_balance, -v_escrow);
    end if;
  end if;

  update public.driver_pay_items i
     set settlement_id = s.id
   where i.organization_id = s.organization_id and i.driver_id = s.driver_id
     and i.settlement_id is null and i.archived_at is null and i.item_on <= s.pay_on;
  for r in
    select i.id, i.kind, i.amount_cents, i.note, l.load_number
      from public.driver_pay_items i
      left join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
     where i.organization_id = s.organization_id and i.settlement_id = s.id
     order by i.item_on, i.created_at, i.id
  loop
    v_seq := v_seq + 1;
    insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, pay_item_id, load_number, description, amount_cents)
    values (s.organization_id, s.id, v_seq, r.kind, r.id, r.load_number, r.note,
            case when r.kind in ('advance', 'fine', 'deduction') then -r.amount_cents else r.amount_cents end);
  end loop;

  update public.driver_settlements x
     set pay_method = t.pay_method, loads_count = v_loads, loaded_mi = v_loaded, empty_mi = v_empty,
         linehaul_cents = v_lh, fuel_surcharge_cents = v_fsc, detention_cents = v_det
   where x.id = s.id;
  perform public.settlement_refresh_totals(s.id);
end;
$$;

revoke all on function public.settlement_fill(uuid) from public, anon, authenticated;

-- ── 1. Net by truck: every truck expense ───────────────────────────────────

-- The costs of each truck of the period (the By truck table of Reports):
-- fuel, tolls and other expenses (DEF, scale, parking, other: live expenses
-- by their day), maintenance (completed, not archived repair orders of the
-- truck by completion day, parts plus labor). One row per truck with any of
-- them, with its unit number (archived trucks too). report_period checks
-- reports view.
drop function public.report_truck_costs(uuid, date, date);
create function public.report_truck_costs(p_org uuid, p_from date, p_to date)
returns table (truck_id uuid, unit_number text, fuel_cents bigint, toll_cents bigint, other_cents bigint, maintenance_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_first date;
  v_last date;
begin
  select b.o_first, b.o_last into v_first, v_last from public.report_period(p_org, p_from, p_to) b;
  return query
    with c as (
      select e.truck_id as t,
             case when e.kind = 'fuel' then e.amount_cents else 0 end as fuel,
             case when e.kind = 'toll' then e.amount_cents else 0 end as toll,
             case when e.kind not in ('fuel', 'toll') then e.amount_cents else 0 end as other,
             0::bigint as maint
        from public.unit_expenses e
       where e.organization_id = p_org and e.archived_at is null
         and e.occurred_on >= v_first and e.occurred_on <= v_last
      union all
      select r.truck_id, 0, 0, 0, coalesce(r.parts_cents, 0) + coalesce(r.labor_cents, 0)
        from public.repair_orders r
       where r.organization_id = p_org and r.unit_type = 'truck' and r.truck_id is not null
         and r.status = 'completed' and r.archived_at is null
         and r.completed_on >= v_first and r.completed_on <= v_last
    )
    select c.t,
           (select t.unit_number from public.trucks t where t.organization_id = p_org and t.id = c.t),
           coalesce(pg_catalog.sum(c.fuel), 0)::bigint,
           coalesce(pg_catalog.sum(c.toll), 0)::bigint,
           coalesce(pg_catalog.sum(c.other), 0)::bigint,
           coalesce(pg_catalog.sum(c.maint), 0)::bigint
      from c
     group by c.t
     order by c.t;
end;
$$;

revoke all on function public.report_truck_costs(uuid, date, date) from public, anon, authenticated;
grant execute on function public.report_truck_costs(uuid, date, date) to authenticated;

-- ── 2. Empty miles over every delivered load ───────────────────────────────

-- The headline numbers of a period, one row (0011), with the empty-mile sums
-- over every delivered load: empty_tenths (a missing value as 0),
-- empty_base_loaded_tenths (every load's loaded miles, as loaded_tenths),
-- empty_known (loads with their empty miles recorded).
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
    (select coalesce(pg_catalog.sum(r.empty_tenths), 0) from r)::bigint,
    (select coalesce(pg_catalog.sum(r.loaded_tenths), 0) from r)::bigint,
    (select pg_catalog.count(*) from r where r.empty_tenths is not null)::int,
    (select pg_catalog.count(*) from r where r.on_time)::int,
    (select pg_catalog.count(*) from r where r.on_time is not null)::int,
    (select pg_catalog.count(*) from c where c.cents > 0)::int,
    (select coalesce(pg_catalog.sum(c.cents), 0) from c where c.cents > 0)::bigint;
$$;

revoke all on function public.report_summary(uuid, date, date) from public, anon, authenticated;
grant execute on function public.report_summary(uuid, date, date) to authenticated;

-- ── 4. The fuel of the trucks that delivered ───────────────────────────────

-- Each week of the range (from Sunday, the room's zone, as stats_weekly) with
-- the live fuel expenses dated in it whose truck delivered at least one load
-- in that same week (report_loads: delivered, not archived, by the room's
-- day of delivery). Weeks without such fuel have no row. stats_period of
-- 0011 checks reports view and the 53 weeks.
create or replace function public.stats_delivering_fuel(p_org uuid, p_from date, p_to date)
returns table (week_start date, fuel_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_first date;
  v_last date;
begin
  select b.o_first, b.o_last into v_first, v_last from public.stats_period(p_org, p_from, p_to) b;
  return query
    with moved as (
      select distinct (r.delivered_on - extract(dow from r.delivered_on)::int)::date as w, r.truck_id as t
        from public.report_loads(p_org, p_from, p_to) r
       where r.truck_id is not null
    )
    select f.w, coalesce(pg_catalog.sum(f.amount_cents), 0)::bigint
      from (
        select (e.occurred_on - extract(dow from e.occurred_on)::int)::date as w, e.truck_id as t, e.amount_cents
          from public.unit_expenses e
         where e.organization_id = p_org
           and e.archived_at is null
           and e.kind = 'fuel'
           and e.occurred_on >= v_first
           and e.occurred_on <= v_last
      ) f
      join moved m on m.w = f.w and m.t = f.t
     group by f.w
     order by f.w;
end;
$$;

revoke all on function public.stats_delivering_fuel(uuid, date, date) from public, anon, authenticated;
grant execute on function public.stats_delivering_fuel(uuid, date, date) to authenticated;

-- ── 5. Expenses: the 5-year limit for client writes (correction to 0024) ──

-- Before insert or update on unit_expenses: an archived expense is closed
-- (expense_archived); a new day is not after today in the room's zone
-- (date_in_future, every writer) nor, for a client's write, more than 5
-- years before it (expense_date_too_old); an edit that keeps the day passes.
create or replace function public.guard_unit_expense()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  if tg_op = 'UPDATE' and old.archived_at is not null then
    raise exception 'expense_archived';
  end if;
  if tg_op = 'INSERT' or new.occurred_on is distinct from old.occurred_on then
    v_today := public.room_today(new.organization_id);
    if new.occurred_on > v_today then
      raise exception 'date_in_future';
    end if;
    if pg_catalog.current_setting('role', true) = 'authenticated' and new.occurred_on < (v_today - interval '5 years')::date then
      raise exception 'expense_date_too_old';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_unit_expense() from public, anon, authenticated;

-- ── Checks of this migration ───────────────────────────────────────────────

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and column_name in ('loaded_rate_cents', 'empty_rate_cents', 'rate_cents')
               and table_name in ('driver_pay_terms', 'driver_settlement_lines')) then
    raise exception '0028: a rate column in cents is left';
  end if;
  if not has_function_privilege('authenticated', 'public.stats_delivering_fuel(uuid, date, date)', 'execute')
     or has_function_privilege('anon', 'public.stats_delivering_fuel(uuid, date, date)', 'execute')
     or not has_function_privilege('authenticated', 'public.report_truck_costs(uuid, date, date)', 'execute')
     or has_function_privilege('anon', 'public.report_truck_costs(uuid, date, date)', 'execute')
     or has_function_privilege('authenticated', 'public.settlement_fill(uuid)', 'execute') then
    raise exception '0028: wrong execute rights';
  end if;
  if not has_column_privilege('authenticated', 'public.driver_pay_terms', 'loaded_rate_mills', 'insert')
     or not has_column_privilege('authenticated', 'public.driver_pay_terms', 'empty_rate_mills', 'update') then
    raise exception '0028: the renamed rate columns lost their grants';
  end if;
end;
$$;

commit;
