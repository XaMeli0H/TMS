-- 0016. Truck expenses: fuel, DEF, tolls and other costs of a truck (Phase 11,
-- docs/superpowers/specs/2026-11-16-phase-11-truck-expenses-design.md).
--
-- One row per expense (unit_expenses): its kind, its day (a calendar day of
-- the room's zone, never after today there), the truck it belongs to (always
-- one, of the same room), optionally the driver and the load (of the same
-- room: composite foreign keys on (organization_id, id)), the amount in
-- integer cents (above zero), the gallons (required and above zero for fuel,
-- allowed for DEF, refused for every other kind), the state of the purchase
-- (for IFTA later), the vendor, the odometer and a note. `source` is manual
-- for the screen's rows; rts and ipass wait for the card and toll imports,
-- whose `external_ref` is unique per room and source (a second import of
-- the same line is refused). No hard delete: archived_at.
--
-- Rights: read with accounting view, write with accounting edit (RLS through
-- module_org_ids / edit_org_ids). An archived expense is closed
-- (expense_archived). The Reports and Stats sums leave only through the
-- owner-rights functions of section 5, each checking reports view itself
-- (report_period / stats_period of 0011): sums per week, month or truck,
-- never an expense row.
--
-- src/lib/expenses/form.ts states the same rules for the form (the kinds,
-- the gallons, the day not in the future); src/lib/expenses/calc.ts divides
-- what these functions add up (price per gallon, fuel-adjusted per mile).
--
-- Codes (P0001, the code as the message; src/lib/expenses/db-errors.ts):
-- date_in_future, expense_archived; forbidden (42501).

begin;

-- ── 1. Table ───────────────────────────────────────────────────────────────

create table public.unit_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('fuel', 'def', 'toll', 'scale', 'parking', 'other')),
  -- A day of the room's zone, not after today there (guard_unit_expense).
  occurred_on date not null,
  truck_id uuid not null,
  driver_id uuid,
  load_id uuid,
  amount_cents bigint not null check (amount_cents between 1 and 100000000),
  gallons numeric(10,3) check (gallons > 0 and gallons <= 100000),
  -- The state of the purchase (IFTA later), two capital letters.
  state char(2) check (state ~ '^[A-Z]{2}$'),
  vendor text check (length(vendor) <= 120),
  odometer_mi numeric(10,1) check (odometer_mi >= 0 and odometer_mi <= 9999999),
  notes text check (length(notes) <= 500),
  source text not null default 'manual' check (source in ('manual', 'rts', 'ipass')),
  -- The import's own line id (the card transaction, the toll).
  external_ref text check (length(external_ref) between 1 and 100),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint unit_expenses_truck_fk foreign key (organization_id, truck_id)
    references public.trucks (organization_id, id),
  constraint unit_expenses_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint unit_expenses_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  constraint unit_expenses_gallons check (
    (kind = 'fuel' and gallons is not null)
    or kind = 'def'
    or (kind not in ('fuel', 'def') and gallons is null)
  )
);

-- An imported line once per room and source.
create unique index unit_expenses_external_ref_key on public.unit_expenses (organization_id, source, external_ref)
  where external_ref is not null;
-- The Expenses tab and the sums: a room's live expenses by day.
create index unit_expenses_day_idx on public.unit_expenses (organization_id, occurred_on desc, id)
  where archived_at is null;
-- The truck card and the By truck report.
create index unit_expenses_truck_idx on public.unit_expenses (organization_id, truck_id, occurred_on)
  where archived_at is null;

-- ── 2. The rules of the row ────────────────────────────────────────────────

-- Before insert or update on unit_expenses: an archived expense is closed
-- (expense_archived); a new day is not after today in the room's zone
-- (date_in_future; an edit that keeps the day passes, whatever the day).
create or replace function public.guard_unit_expense()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.archived_at is not null then
    raise exception 'expense_archived';
  end if;
  if (tg_op = 'INSERT' or new.occurred_on is distinct from old.occurred_on)
     and new.occurred_on > public.room_today(new.organization_id) then
    raise exception 'date_in_future';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_unit_expense() from public, anon, authenticated;

-- ── 3. Triggers ────────────────────────────────────────────────────────────

create trigger unit_expenses_guard
  before insert or update on public.unit_expenses
  for each row execute function public.guard_unit_expense();
create trigger unit_expenses_set_updated_at
  before update on public.unit_expenses
  for each row execute function public.set_updated_at();
create trigger unit_expenses_prevent_org_change
  before update on public.unit_expenses
  for each row execute function public.prevent_org_change();

-- ── 4. Row level security, policies and privileges ─────────────────────────

alter table public.unit_expenses enable row level security;

create policy "unit_expenses select" on public.unit_expenses
  for select to authenticated
  using (organization_id in (select public.module_org_ids('accounting')));
create policy "unit_expenses insert" on public.unit_expenses
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('accounting')));
create policy "unit_expenses update" on public.unit_expenses
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('accounting')))
  with check (organization_id in (select public.edit_org_ids('accounting')));

-- source and external_ref belong to the imports (service key), not to the screen.
revoke all on table public.unit_expenses from public, anon, authenticated;
grant select on table public.unit_expenses to authenticated;
grant insert (organization_id, kind, occurred_on, truck_id, driver_id, load_id, amount_cents, gallons, state, vendor, odometer_mi, notes)
  on table public.unit_expenses to authenticated;
grant update (kind, occurred_on, truck_id, driver_id, load_id, amount_cents, gallons, state, vendor, odometer_mi, notes, archived_at)
  on table public.unit_expenses to authenticated;
grant all on table public.unit_expenses to service_role;

-- ── 5. Reads ───────────────────────────────────────────────────────────────

-- The form's trucks and drivers (accounting view in p_org, else forbidden):
-- an accounting user may not have the trucks or drivers right. Archived ones
-- too, marked, so an edit keeps its own; by kind, then number.
create or replace function public.expense_options(p_org uuid)
returns table (kind text, id uuid, label text, archived boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select x.kind, x.id, x.label, x.archived
      from (
        select 'truck'::text as kind, t.id, t.unit_number as label, t.archived_at is not null as archived, t.unit_number as sort_key
          from public.trucks t where t.organization_id = p_org
        union all
        select 'driver'::text, d.id, d.driver_number || ' · ' || pg_catalog.concat_ws(' ', d.first_name, d.last_name), d.archived_at is not null, d.driver_number
          from public.drivers d where d.organization_id = p_org
      ) x
     order by x.kind desc, x.sort_key, x.id
     limit 2000;
end;
$$;

-- The load of room p_org with number p_load_number (the form types the
-- number: an accounting user may not have the loads right), or null
-- (accounting view in p_org, else forbidden).
create or replace function public.expense_load_lookup(p_org uuid, p_load_number text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_org is null or not (p_org in (select public.module_org_ids('accounting'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select l.id into v_id from public.loads l
   where l.organization_id = p_org and l.load_number = pg_catalog.btrim(p_load_number)
   limit 1;
  return v_id;
end;
$$;

-- Live expenses of the range by week of their day (from Sunday) and kind:
-- how many, the amount in cents and the gallons in thousandths (an integer:
-- the screen divides). stats_period of 0011 checks reports view and the
-- 53 weeks. Weeks without expenses have no row.
create or replace function public.stats_expenses(p_org uuid, p_from date, p_to date)
returns table (week_start date, kind text, entries int, amount_cents bigint, gallons_milli bigint)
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
    select (e.occurred_on - extract(dow from e.occurred_on)::int)::date,
           e.kind,
           pg_catalog.count(*)::int,
           coalesce(pg_catalog.sum(e.amount_cents), 0)::bigint,
           coalesce(pg_catalog.sum(e.gallons * 1000), 0)::bigint
      from public.unit_expenses e
     where e.organization_id = p_org
       and e.archived_at is null
       and e.occurred_on >= v_first
       and e.occurred_on <= v_last
     group by 1, 2
     order by 1, 2;
end;
$$;

-- The same by month of the day (its first day). report_period of 0011
-- checks reports view and the 400 days.
create or replace function public.stats_expenses_monthly(p_org uuid, p_from date, p_to date)
returns table (month_start date, kind text, entries int, amount_cents bigint, gallons_milli bigint)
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
    select pg_catalog.date_trunc('month', e.occurred_on::timestamp)::date,
           e.kind,
           pg_catalog.count(*)::int,
           coalesce(pg_catalog.sum(e.amount_cents), 0)::bigint,
           coalesce(pg_catalog.sum(e.gallons * 1000), 0)::bigint
      from public.unit_expenses e
     where e.organization_id = p_org
       and e.archived_at is null
       and e.occurred_on >= v_first
       and e.occurred_on <= v_last
     group by 1, 2
     order by 1, 2;
end;
$$;

-- The costs of each truck of the period (the By truck table of Reports):
-- fuel and tolls (live expenses of those kinds by their day), maintenance
-- (completed, not archived repair orders of the truck by completion day,
-- parts plus labor). One row per truck with any of them, with its unit
-- number (archived trucks too). report_period checks reports view.
create or replace function public.report_truck_costs(p_org uuid, p_from date, p_to date)
returns table (truck_id uuid, unit_number text, fuel_cents bigint, toll_cents bigint, maintenance_cents bigint)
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
             0::bigint as maint
        from public.unit_expenses e
       where e.organization_id = p_org and e.archived_at is null
         and e.kind in ('fuel', 'toll')
         and e.occurred_on >= v_first and e.occurred_on <= v_last
      union all
      select r.truck_id, 0, 0, coalesce(r.parts_cents, 0) + coalesce(r.labor_cents, 0)
        from public.repair_orders r
       where r.organization_id = p_org and r.unit_type = 'truck' and r.truck_id is not null
         and r.status = 'completed' and r.archived_at is null
         and r.completed_on >= v_first and r.completed_on <= v_last
    )
    select c.t,
           (select t.unit_number from public.trucks t where t.organization_id = p_org and t.id = c.t),
           coalesce(pg_catalog.sum(c.fuel), 0)::bigint,
           coalesce(pg_catalog.sum(c.toll), 0)::bigint,
           coalesce(pg_catalog.sum(c.maint), 0)::bigint
      from c
     group by c.t
     order by c.t;
end;
$$;

revoke all on function public.expense_options(uuid) from public, anon, authenticated;
revoke all on function public.expense_load_lookup(uuid, text) from public, anon, authenticated;
revoke all on function public.stats_expenses(uuid, date, date) from public, anon, authenticated;
revoke all on function public.stats_expenses_monthly(uuid, date, date) from public, anon, authenticated;
revoke all on function public.report_truck_costs(uuid, date, date) from public, anon, authenticated;
grant execute on function public.expense_options(uuid) to authenticated;
grant execute on function public.expense_load_lookup(uuid, text) to authenticated;
grant execute on function public.stats_expenses(uuid, date, date) to authenticated;
grant execute on function public.stats_expenses_monthly(uuid, date, date) to authenticated;
grant execute on function public.report_truck_costs(uuid, date, date) to authenticated;

-- ── 6. View ────────────────────────────────────────────────────────────────
-- Owner rights on purpose, its own room gate (as the views of 0013 and
-- 0015): an accounting user may not have the trucks, drivers or loads right,
-- yet sees the expense's truck number, driver's name and load number. Every
-- join is on (organization_id, id); security_barrier keeps a caller's
-- filters after the gate.

create view public.unit_expense_list with (security_invoker = false, security_barrier = true) as
select
  e.id,
  e.organization_id,
  e.kind,
  e.occurred_on,
  e.truck_id,
  t.unit_number as truck_unit_number,
  e.driver_id,
  d.driver_number,
  case when d.id is null then null else pg_catalog.concat_ws(' ', d.first_name, d.last_name) end as driver_name,
  e.load_id,
  l.load_number,
  e.amount_cents,
  e.gallons,
  e.state,
  e.vendor,
  e.odometer_mi,
  e.notes,
  e.source,
  e.external_ref,
  e.archived_at,
  e.created_at,
  e.updated_at
from public.unit_expenses e
join public.trucks t on t.organization_id = e.organization_id and t.id = e.truck_id
left join public.drivers d on d.organization_id = e.organization_id and d.id = e.driver_id
left join public.loads l on l.organization_id = e.organization_id and l.id = e.load_id
where e.organization_id in (select public.module_org_ids('accounting'));

revoke all on table public.unit_expense_list from public, anon, authenticated;
grant select on table public.unit_expense_list to authenticated;
grant select on table public.unit_expense_list to service_role;

-- ── 7. Self-tests inside this transaction ──────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_truck uuid;
  v_failed boolean;
begin
  foreach t in array array['public.unit_expenses', 'public.unit_expense_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0016: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0016: authenticated may delete, truncate, reference or trigger on %', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.unit_expense_list', 'insert,update')
     or has_any_column_privilege('authenticated', 'public.unit_expense_list', 'insert,update') then
    raise exception '0016: authenticated may write unit_expense_list';
  end if;
  foreach r in array array['organization_id', 'source', 'external_ref', 'created_at', 'updated_at', 'id'] loop
    if has_column_privilege('authenticated', 'public.unit_expenses', r, 'update') then
      raise exception '0016: authenticated may update unit_expenses.%', r;
    end if;
  end loop;
  foreach r in array array['source', 'external_ref', 'archived_at'] loop
    if has_column_privilege('authenticated', 'public.unit_expenses', r, 'insert') then
      raise exception '0016: authenticated may insert unit_expenses.%', r;
    end if;
  end loop;

  foreach t in array array['public.expense_options(uuid)', 'public.expense_load_lookup(uuid, text)', 'public.stats_expenses(uuid, date, date)',
                           'public.stats_expenses_monthly(uuid, date, date)', 'public.report_truck_costs(uuid, date, date)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0016: wrong execute grants on %', t;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.guard_unit_expense()', 'execute') or has_function_privilege('authenticated', 'public.guard_unit_expense()', 'execute') then
    raise exception '0016: a client may execute guard_unit_expense';
  end if;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('guard_unit_expense', 'expense_options', 'expense_load_lookup', 'stats_expenses', 'stats_expenses_monthly', 'report_truck_costs')
       and not (p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0016: an expenses function is not security definer with search_path = ''''';
  end if;
  if (select pg_catalog.count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
       and p.proname in ('guard_unit_expense', 'expense_options', 'expense_load_lookup', 'stats_expenses', 'stats_expenses_monthly', 'report_truck_costs')) <> 6 then
    raise exception '0016: an expenses function has more than one signature';
  end if;
  if not exists (
    select 1 from pg_class c
     where c.oid = 'public.unit_expense_list'::regclass and c.relkind = 'v'
       and 'security_barrier=true' = any (c.reloptions)
       and 'security_invoker=false' = any (c.reloptions)
  ) then
    raise exception '0016: unit_expense_list must be security_invoker=false and security_barrier=true';
  end if;

  -- Without a signed-in caller every read refuses (forbidden), whatever the room.
  foreach t in array array[
    $q$select * from public.expense_options(gen_random_uuid())$q$,
    $q$select public.expense_load_lookup(gen_random_uuid(), '2611-00001')$q$,
    $q$select * from public.stats_expenses(gen_random_uuid(), '2030-01-01', '2030-03-31')$q$,
    $q$select * from public.stats_expenses_monthly(gen_random_uuid(), '2030-01-01', '2030-12-31')$q$,
    $q$select * from public.report_truck_costs(gen_random_uuid(), '2030-01-01', '2030-01-31')$q$] loop
    begin
      v_failed := false;
      execute t;
    exception when insufficient_privilege then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0016: answered without a caller: %', t;
    end if;
  end loop;

  -- The row's checks: gallons by kind, the amount above zero, the state, the source.
  insert into public.organizations (name, timezone) values ('0016 self-test', 'America/Chicago') returning id into v_org;
  insert into public.trucks (organization_id, unit_number) values (v_org, 'ST-1') returning id into v_truck;
  foreach r in array array[
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents) values ('%1$s', 'fuel', '2020-01-01', '%2$s', 100)$q$,
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents, gallons) values ('%1$s', 'fuel', '2020-01-01', '%2$s', 100, 0)$q$,
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents, gallons) values ('%1$s', 'toll', '2020-01-01', '%2$s', 100, 1)$q$,
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents) values ('%1$s', 'toll', '2020-01-01', '%2$s', 0)$q$,
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents) values ('%1$s', 'tip', '2020-01-01', '%2$s', 100)$q$,
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents, state) values ('%1$s', 'toll', '2020-01-01', '%2$s', 100, 'il')$q$,
    $q$insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents, source) values ('%1$s', 'toll', '2020-01-01', '%2$s', 100, 'ezpass')$q$] loop
    begin
      v_failed := false;
      execute pg_catalog.format(r, v_org, v_truck);
    exception when check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0016: the check accepted: %', r;
    end if;
  end loop;
  -- A day after today in the room's zone.
  begin
    v_failed := false;
    insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents)
    values (v_org, 'toll', public.room_today(v_org) + 1, v_truck, 100);
  exception when others then
    v_failed := sqlerrm = 'date_in_future';
  end;
  if not v_failed then
    raise exception '0016: an expense after today was accepted';
  end if;
  -- DEF with and without gallons is fine.
  insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents, gallons) values (v_org, 'def', '2020-01-01', v_truck, 100, 2.5);
  insert into public.unit_expenses (organization_id, kind, occurred_on, truck_id, amount_cents) values (v_org, 'def', '2020-01-01', v_truck, 100);

  delete from public.unit_expenses where organization_id = v_org;
  delete from public.trucks where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
