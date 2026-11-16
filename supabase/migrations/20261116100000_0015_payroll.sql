-- 0015. Payroll: weekly driver settlements (Phase 10,
-- docs/superpowers/specs/2026-11-16-phase-10-payroll-design.md).
--
-- A driver's pay terms (driver_pay_terms, one row per driver): per mile
-- (cents per loaded mile) or a percent of the load's linehaul (with the fuel
-- surcharge when the flag says so); cents per empty mile (none: empty miles
-- are unpaid); the driver's share of detention in percent; a weekly escrow
-- contribution in cents up to an optional target. One-off amounts
-- (driver_pay_items): advance, fine, deduction (minus), reimbursement, bonus,
-- escrow refund (plus); each waits for the driver's next settlement whose pay
-- day is on or after its day, and is tied to it once taken.
--
-- A settlement (driver_settlements, ST-YYMM-NNNN, a counter per room and
-- month of creation in the room's zone) is one driver's week: Tuesday 00:00
-- to Monday 23:59:59 in the room's zone (week_start is the Tuesday,
-- week_end the Monday, pay_on the Friday after). A load belongs to the week
-- of its Delivered step (loads.delivered_at). Its lines
-- (driver_settlement_lines) each keep their formula (miles × cents per mile,
-- or base × percent) and a signed amount in cents: earnings plus,
-- deductions minus, each rounded to the cent half up on its own line.
--
-- States: draft → approved → paid; void from any state but void. Only these
-- owner-rights functions write settlements and lines, each checking the room
-- and payroll:edit itself (not_found when the settlement is not in p_org or
-- the caller has no payroll:view there; forbidden without payroll:edit):
--   settlement_build        drafts for every driver of a week with delivered
--                           loads not yet paid or waiting items (batch);
--   settlement_recalculate  a draft's lines again from the current terms
--                           (keeps its items, takes newly waiting ones);
--   settlement_add_item, settlement_remove_item   a one-off line of a draft
--                           (removed: the item waits again);
--   settlement_approve      draft → approved, once the week has ended;
--   settlement_mark_paid    approved → paid (day, method, reference);
--   settlement_mark_sent    the sheet was sent to the driver (approved, paid);
--   settlement_void         any but void → void with a note; its loads and
--                           items are free again.
-- A load is paid once: a unique index over the live lines (is_live, false
-- once the settlement is void) refuses a second live settlement with it.
--
-- src/lib/payroll/week.ts, calc.ts and status-machine.ts state the same rules
-- (the week, each line, the totals, escrow, the states);
-- scripts/qa-payroll-parity.ts runs the same scenarios through both and
-- compares (part of `npm run qa:rls`). Change both together.
--
-- Escrow balance of a driver: minus the sum of his escrow and escrow refund
-- lines in settlements that are not void.
--
-- Codes (P0001, the code as the message; src/lib/payroll/db-errors.ts):
-- not_found, forbidden (42501), stale_record, week_invalid, no_pay_terms,
-- not_draft, not_approved, week_not_ended, paid_date_invalid, invalid_choice,
-- invalid_input, note_required, note_too_long, cannot_void, already_sent,
-- item_in_settlement, item_archived.

begin;

-- ── 1. Tables ──────────────────────────────────────────────────────────────

-- no client access: written only by next_settlement_number()
create table public.settlement_number_counters (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- YYMM in the room's time zone.
  period text not null check (period ~ '^\d{4}$'),
  last_value int not null check (last_value >= 0),
  primary key (organization_id, period)
);

create table public.driver_pay_terms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id uuid not null,
  pay_method text not null check (pay_method in ('per_mile', 'percent')),
  -- Cents per loaded mile (per_mile only).
  loaded_rate_cents int check (loaded_rate_cents between 0 and 1000),
  -- Cents per empty mile; null: empty miles are not paid.
  empty_rate_cents int check (empty_rate_cents between 0 and 1000),
  -- Percent of the load's linehaul (percent only), two decimals.
  pay_percent numeric(5,2) check (pay_percent > 0 and pay_percent <= 100),
  -- The percent counts the fuel surcharge too.
  percent_includes_fuel boolean not null default false,
  -- The driver's share of the load's detention charges.
  detention_share_pct numeric(5,2) not null default 0 check (detention_share_pct between 0 and 100),
  escrow_weekly_cents bigint not null default 0 check (escrow_weekly_cents between 0 and 100000000),
  -- Null: no limit.
  escrow_target_cents bigint check (escrow_target_cents between 1 and 1000000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_pay_terms_driver_key unique (organization_id, driver_id),
  constraint driver_pay_terms_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint driver_pay_terms_method check (
    (pay_method = 'per_mile' and loaded_rate_cents is not null and pay_percent is null and not percent_includes_fuel)
    or (pay_method = 'percent' and pay_percent is not null and loaded_rate_cents is null)
  )
);

create table public.driver_settlements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Always issued by driver_settlements_assign_number (next_settlement_number).
  settlement_number text not null check (settlement_number ~ '^ST-\d{4}-\d{4,}$'),
  driver_id uuid not null,
  -- The Tuesday the week starts on, the Monday it ends on, the Friday it is paid on.
  week_start date not null check (extract(isodow from week_start) = 2),
  week_end date not null,
  pay_on date not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'paid', 'void')),
  -- The terms' method when the lines were last built.
  pay_method text not null check (pay_method in ('per_mile', 'percent')),
  -- The week's loads on this settlement and what they carried.
  loads_count int not null default 0 check (loads_count >= 0),
  loaded_mi numeric(12,1) not null default 0 check (loaded_mi >= 0),
  empty_mi numeric(12,1) not null default 0 check (empty_mi >= 0),
  linehaul_cents bigint not null default 0 check (linehaul_cents >= 0),
  fuel_surcharge_cents bigint not null default 0 check (fuel_surcharge_cents >= 0),
  detention_cents bigint not null default 0 check (detention_cents >= 0),
  -- Totals of the lines: gross (the loads' lines), adjustments (escrow and
  -- one-off lines, signed), earnings (plus lines), deductions (minus lines,
  -- as a positive number), net = what is paid.
  gross_cents bigint not null default 0,
  adjustments_cents bigint not null default 0,
  earnings_cents bigint not null default 0 check (earnings_cents >= 0),
  deductions_cents bigint not null default 0 check (deductions_cents >= 0),
  net_cents bigint not null default 0,
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  paid_on date,
  payment_method text check (payment_method in ('ach', 'check', 'cash', 'other')),
  payment_reference text check (length(payment_reference) <= 100),
  paid_at timestamptz,
  paid_by uuid references auth.users (id) on delete set null,
  -- The sheet was sent to the driver (no e-mail is sent: a mark only).
  sent_at timestamptz,
  sent_by uuid references auth.users (id) on delete set null,
  voided_at timestamptz,
  void_note text check (length(void_note) <= 500),
  voided_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_settlements_number_key unique (organization_id, settlement_number),
  -- Target of the lines' and items' composite foreign keys.
  unique (organization_id, id),
  constraint driver_settlements_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint driver_settlements_week check (week_end = week_start + 6 and pay_on = week_start + 10),
  constraint driver_settlements_totals check (net_cents = gross_cents + adjustments_cents and net_cents = earnings_cents - deductions_cents),
  constraint driver_settlements_approved check (
    (status <> 'draft' or approved_at is null) and (status not in ('approved', 'paid') or approved_at is not null)
  ),
  constraint driver_settlements_paid check (
    (status <> 'paid' or paid_on is not null)
    and (status not in ('draft', 'approved') or paid_on is null)
    and ((paid_on is null) = (payment_method is null))
    and ((paid_on is null) = (paid_at is null))
    and (payment_reference is null or paid_on is not null)
    and (paid_on is null or paid_on > week_end)
  ),
  constraint driver_settlements_sent check (sent_at is null or approved_at is not null),
  constraint driver_settlements_void check (
    (status = 'void') = (voided_at is not null)
    and (voided_at is null) = (void_note is null)
    and (void_note is null or length(btrim(void_note)) > 0)
  )
);

-- One live (not void) settlement per driver and week.
create unique index driver_settlements_one_live_key on public.driver_settlements (organization_id, driver_id, week_start) where status <> 'void';
-- The Payroll screen: a room's week by state.
create index driver_settlements_week_idx on public.driver_settlements (organization_id, week_start, status);
-- The driver card: a driver's latest settlements.
create index driver_settlements_driver_idx on public.driver_settlements (organization_id, driver_id, week_start desc);

create table public.driver_pay_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id uuid not null,
  kind text not null check (kind in ('advance', 'fine', 'deduction', 'reimbursement', 'bonus', 'escrow_refund')),
  -- The day it happened; it waits for the first settlement paid on or after it.
  item_on date not null,
  -- Always positive: the kind gives the sign (advance, fine, deduction: minus).
  amount_cents bigint not null check (amount_cents between 1 and 100000000),
  note text check (length(note) <= 200),
  load_id uuid,
  -- The settlement that took it; null while it waits.
  settlement_id uuid,
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint driver_pay_items_driver_fk foreign key (organization_id, driver_id)
    references public.drivers (organization_id, id),
  constraint driver_pay_items_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  constraint driver_pay_items_settlement_fk foreign key (organization_id, settlement_id)
    references public.driver_settlements (organization_id, id),
  constraint driver_pay_items_archived check (archived_at is null or settlement_id is null)
);

-- A driver's waiting items (the card, the build).
create index driver_pay_items_driver_idx on public.driver_pay_items (organization_id, driver_id, item_on) where settlement_id is null and archived_at is null;
create index driver_pay_items_settlement_idx on public.driver_pay_items (settlement_id) where settlement_id is not null;

create table public.driver_settlement_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  settlement_id uuid not null,
  sequence smallint not null check (sequence >= 1),
  kind text not null check (kind in (
    'load_pay', 'empty_miles', 'detention', 'escrow',
    'advance', 'fine', 'deduction', 'reimbursement', 'bonus', 'escrow_refund'
  )),
  load_id uuid,
  pay_item_id uuid,
  -- What the sheet prints of the load, copied when the line was built (a
  -- payroll user may not have the loads right).
  load_number text,
  route text check (length(route) <= 220),
  delivered_on date,
  -- The item's note.
  description text check (length(description) <= 200),
  -- The formula: miles × rate_cents, or base_cents × pay_percent / 100; escrow keeps the balance before it in base_cents.
  quantity numeric(10,1) check (quantity >= 0),
  rate_cents int check (rate_cents >= 0),
  pay_percent numeric(5,2) check (pay_percent >= 0 and pay_percent <= 100),
  base_cents bigint,
  amount_cents bigint not null,
  -- False once the settlement is void: the load and the item are free again.
  is_live boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_settlement_lines_sequence_key unique (settlement_id, sequence),
  constraint driver_settlement_lines_settlement_fk foreign key (organization_id, settlement_id)
    references public.driver_settlements (organization_id, id),
  constraint driver_settlement_lines_load_fk foreign key (organization_id, load_id)
    references public.loads (organization_id, id),
  constraint driver_settlement_lines_item_fk foreign key (organization_id, pay_item_id)
    references public.driver_pay_items (organization_id, id),
  constraint driver_settlement_lines_refs check (
    (kind in ('load_pay', 'empty_miles', 'detention') and load_id is not null and pay_item_id is null)
    or (kind = 'escrow' and load_id is null and pay_item_id is null)
    or (kind in ('advance', 'fine', 'deduction', 'reimbursement', 'bonus', 'escrow_refund') and pay_item_id is not null and load_id is null)
  ),
  constraint driver_settlement_lines_sign check (
    (kind in ('escrow', 'advance', 'fine', 'deduction') and amount_cents <= 0)
    or (kind not in ('escrow', 'advance', 'fine', 'deduction') and amount_cents >= 0)
  )
);

-- A load is paid once: at most one live line of each kind per load.
create unique index driver_settlement_lines_load_once on public.driver_settlement_lines (load_id, kind) where is_live and load_id is not null;
-- An item is taken once.
create unique index driver_settlement_lines_item_once on public.driver_settlement_lines (pay_item_id) where is_live and pay_item_id is not null;
create index driver_settlement_lines_settlement_idx on public.driver_settlement_lines (settlement_id, sequence);

-- ── 2. Numbering and the week ──────────────────────────────────────────────

-- The next settlement number of room p_org for the month of p_at in the
-- room's time zone: ST-YYMM-NNNN. Owner rights (writes the counters, which no
-- client may touch). Callable by service_role only.
create or replace function public.next_settlement_number(p_org uuid, p_at timestamptz default now())
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_period text;
  v_value int;
begin
  if p_org is null or p_at is null then
    raise exception 'next_settlement_number: room and time are required' using errcode = '22004';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  if v_tz is null then
    raise exception 'next_settlement_number: unknown room' using errcode = '23503';
  end if;
  v_period := pg_catalog.to_char(p_at at time zone v_tz, 'YYMM');
  insert into public.settlement_number_counters as c (organization_id, period, last_value)
  values (p_org, v_period, 1)
  on conflict (organization_id, period) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  return 'ST-' || v_period || '-' || pg_catalog.lpad(v_value::text, greatest(4, pg_catalog.length(v_value::text)), '0');
end;
$$;

-- Before insert on driver_settlements: always issues the number.
create or replace function public.assign_settlement_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.settlement_number := public.next_settlement_number(new.organization_id, coalesce(new.created_at, pg_catalog.now()));
  return new;
end;
$$;

-- The Tuesday on or before day p_day (weekStartOf in src/lib/payroll/week.ts).
create or replace function public.payroll_week_start(p_day date)
returns date
language sql
immutable
set search_path = ''
as $$
  select p_day - ((extract(isodow from p_day)::int + 5) % 7);
$$;

-- ── 3. Rules of the client-written rows ───────────────────────────────────

-- Before update on driver_pay_items: an item a settlement took changes only
-- through the settlement functions (item_in_settlement); an archived item is
-- closed (item_archived). The functions only move settlement_id.
create or replace function public.guard_driver_pay_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.archived_at is not null then
    raise exception 'item_archived';
  end if;
  if old.settlement_id is not null and new.settlement_id is not distinct from old.settlement_id
     and (new.kind, new.item_on, new.amount_cents, new.note, new.load_id, new.archived_at, new.driver_id)
         is distinct from (old.kind, old.item_on, old.amount_cents, old.note, old.load_id, old.archived_at, old.driver_id) then
    raise exception 'item_in_settlement';
  end if;
  return new;
end;
$$;

revoke all on function public.next_settlement_number(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.next_settlement_number(uuid, timestamptz) to service_role;
revoke all on function public.assign_settlement_number() from public, anon, authenticated;
revoke all on function public.guard_driver_pay_item() from public, anon, authenticated;
revoke all on function public.payroll_week_start(date) from public, anon;
grant execute on function public.payroll_week_start(date) to authenticated, service_role;

-- ── 4. Triggers ────────────────────────────────────────────────────────────

create trigger settlement_number_counters_prevent_org_change
  before update on public.settlement_number_counters
  for each row execute function public.prevent_org_change();

create trigger driver_pay_terms_set_updated_at
  before update on public.driver_pay_terms
  for each row execute function public.set_updated_at();
create trigger driver_pay_terms_prevent_org_change
  before update on public.driver_pay_terms
  for each row execute function public.prevent_org_change();

create trigger driver_settlements_assign_number
  before insert on public.driver_settlements
  for each row execute function public.assign_settlement_number();
create trigger driver_settlements_set_updated_at
  before update on public.driver_settlements
  for each row execute function public.set_updated_at();
create trigger driver_settlements_prevent_org_change
  before update on public.driver_settlements
  for each row execute function public.prevent_org_change();

create trigger driver_pay_items_guard
  before update on public.driver_pay_items
  for each row execute function public.guard_driver_pay_item();
create trigger driver_pay_items_set_updated_at
  before update on public.driver_pay_items
  for each row execute function public.set_updated_at();
create trigger driver_pay_items_prevent_org_change
  before update on public.driver_pay_items
  for each row execute function public.prevent_org_change();

create trigger driver_settlement_lines_set_updated_at
  before update on public.driver_settlement_lines
  for each row execute function public.set_updated_at();
create trigger driver_settlement_lines_prevent_org_change
  before update on public.driver_settlement_lines
  for each row execute function public.prevent_org_change();

-- ── 5. Row level security, policies and privileges ─────────────────────────

alter table public.settlement_number_counters enable row level security;
alter table public.driver_pay_terms enable row level security;
alter table public.driver_settlements enable row level security;
alter table public.driver_pay_items enable row level security;
alter table public.driver_settlement_lines enable row level security;

create policy "settlement_number_counters select" on public.settlement_number_counters
  for select to authenticated
  using (organization_id in (select public.module_org_ids('payroll')));

create policy "driver_pay_terms select" on public.driver_pay_terms
  for select to authenticated
  using (organization_id in (select public.module_org_ids('payroll')));
create policy "driver_pay_terms insert" on public.driver_pay_terms
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('payroll')));
create policy "driver_pay_terms update" on public.driver_pay_terms
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('payroll')))
  with check (organization_id in (select public.edit_org_ids('payroll')));

create policy "driver_settlements select" on public.driver_settlements
  for select to authenticated
  using (organization_id in (select public.module_org_ids('payroll')));

create policy "driver_pay_items select" on public.driver_pay_items
  for select to authenticated
  using (organization_id in (select public.module_org_ids('payroll')));
create policy "driver_pay_items insert" on public.driver_pay_items
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('payroll')));
create policy "driver_pay_items update" on public.driver_pay_items
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('payroll')))
  with check (organization_id in (select public.edit_org_ids('payroll')));

create policy "driver_settlement_lines select" on public.driver_settlement_lines
  for select to authenticated
  using (organization_id in (select public.module_org_ids('payroll')));

revoke all on table public.settlement_number_counters, public.driver_pay_terms, public.driver_settlements,
  public.driver_pay_items, public.driver_settlement_lines from public, anon, authenticated;
grant select on table public.driver_pay_terms, public.driver_settlements, public.driver_pay_items, public.driver_settlement_lines to authenticated;
grant insert (organization_id, driver_id, pay_method, loaded_rate_cents, empty_rate_cents, pay_percent, percent_includes_fuel,
              detention_share_pct, escrow_weekly_cents, escrow_target_cents)
  on table public.driver_pay_terms to authenticated;
grant update (pay_method, loaded_rate_cents, empty_rate_cents, pay_percent, percent_includes_fuel, detention_share_pct,
              escrow_weekly_cents, escrow_target_cents)
  on table public.driver_pay_terms to authenticated;
grant insert (organization_id, driver_id, kind, item_on, amount_cents, note, load_id)
  on table public.driver_pay_items to authenticated;
grant update (kind, item_on, amount_cents, note, load_id, archived_at)
  on table public.driver_pay_items to authenticated;
grant all on table public.settlement_number_counters, public.driver_pay_terms, public.driver_settlements,
  public.driver_pay_items, public.driver_settlement_lines to service_role;

-- ── 6. The rule: escrow, lines, totals ─────────────────────────────────────

-- A driver's escrow balance: minus the sum of his escrow and escrow refund
-- lines in settlements that are not void, leaving out p_exclude (the
-- settlement being built). Not callable by clients.
create or replace function public.escrow_balance_of(p_org uuid, p_driver uuid, p_exclude uuid default null)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select (0 - coalesce(pg_catalog.sum(x.amount_cents), 0))::bigint
    from public.driver_settlement_lines x
    join public.driver_settlements s on s.organization_id = x.organization_id and s.id = x.settlement_id
   where s.organization_id = p_org and s.driver_id = p_driver and s.status <> 'void'
     and x.kind in ('escrow', 'escrow_refund')
     and (p_exclude is null or s.id <> p_exclude);
$$;

-- A settlement's totals from its lines (settlementTotals in calc.ts). Not callable by clients.
create or replace function public.settlement_refresh_totals(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_gross bigint;
  v_adj bigint;
  v_plus bigint;
  v_minus bigint;
begin
  select coalesce(pg_catalog.sum(x.amount_cents) filter (where x.kind in ('load_pay', 'empty_miles', 'detention')), 0),
         coalesce(pg_catalog.sum(x.amount_cents) filter (where x.kind not in ('load_pay', 'empty_miles', 'detention')), 0),
         coalesce(pg_catalog.sum(x.amount_cents) filter (where x.amount_cents > 0), 0),
         0 - coalesce(pg_catalog.sum(x.amount_cents) filter (where x.amount_cents < 0), 0)
    into v_gross, v_adj, v_plus, v_minus
    from public.driver_settlement_lines x
   where x.settlement_id = p_id;
  update public.driver_settlements s
     set gross_cents = v_gross, adjustments_cents = v_adj, earnings_cents = v_plus, deductions_cents = v_minus, net_cents = v_gross + v_adj
   where s.id = p_id;
end;
$$;

-- Builds the lines of settlement p_id from the driver's current terms
-- (buildSettlement in src/lib/payroll/calc.ts states the same rule):
--   * every delivered, not archived load of the driver whose Delivered step
--     falls in the week (Tuesday 00:00 to the next Tuesday 00:00 in the
--     room's zone) and that no live line of another settlement carries, by
--     delivery time, then number:
--       load_pay: per_mile loaded miles × cents per mile; percent the
--                 linehaul charges (and fuel surcharge with the flag) ×
--                 percent / 100;
--       empty_miles: empty miles × cents per empty mile, when the terms pay
--                 empty miles and the load has some;
--       detention: the detention charges × the driver's share / 100, when both are above zero;
--   * escrow: the weekly contribution, but no more than the target less the
--     balance (other settlements not void); none at or over the target;
--   * the items: those already on this settlement, and every waiting item
--     of the driver whose day is on or before the pay day; by day, then entry.
-- Each amount is rounded to the cent half up. Then the load figures and the
-- totals. Its old lines are replaced. Refuses no_pay_terms. Not callable by clients.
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
      v_amount := pg_catalog.round(coalesce(r.loaded_mi, 0) * t.loaded_rate_cents)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.loaded_rate_cents, v_amount);
    else
      v_base := r.linehaul + case when t.percent_includes_fuel then r.fsc else 0 end;
      v_amount := pg_catalog.round(v_base * t.pay_percent / 100)::bigint;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, pay_percent, base_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'load_pay', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.loaded_mi, t.pay_percent, v_base, v_amount);
    end if;
    if t.empty_rate_cents is not null and coalesce(r.empty_mi, 0) > 0 then
      v_seq := v_seq + 1;
      insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, load_id, load_number, route, delivered_on,
                                                  quantity, rate_cents, amount_cents)
      values (s.organization_id, s.id, v_seq, 'empty_miles', r.id, r.load_number,
              coalesce(nullif(r.origin, ''), '—') || ' → ' || coalesce(nullif(r.dest, ''), '—'), (r.delivered_at at time zone v_tz)::date,
              r.empty_mi, t.empty_rate_cents, pg_catalog.round(r.empty_mi * t.empty_rate_cents)::bigint);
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

revoke all on function public.escrow_balance_of(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.settlement_refresh_totals(uuid) from public, anon, authenticated;
revoke all on function public.settlement_fill(uuid) from public, anon, authenticated;

-- ── 7. State functions ─────────────────────────────────────────────────────

-- Shared start: the settlement p_id of room p_org (not_found when it is not
-- there or the caller has no payroll:view in p_org), payroll:edit
-- (forbidden), the row lock, the stale check against its updated_at. Not
-- callable by clients.
create or replace function public.lock_settlement(p_org uuid, p_id uuid, p_expected timestamptz)
returns public.driver_settlements
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
begin
  if public.verified_uid() is null or p_org is null or p_id is null
     or not (p_org in (select public.module_org_ids('payroll')))
     or not exists (select 1 from public.driver_settlements s where s.id = p_id and s.organization_id = p_org) then
    raise exception 'not_found';
  end if;
  if not (p_org in (select public.edit_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v from public.driver_settlements s where s.id = p_id and s.organization_id = p_org for update;
  if not found then
    raise exception 'not_found';
  end if;
  if p_expected is null or v.updated_at <> p_expected then
    raise exception 'stale_record';
  end if;
  return v;
end;
$$;

-- Drafts for the week starting p_week_start (a Tuesday, not after today in
-- the room's zone; else week_invalid): one for every driver of the room with
-- pay terms and no live settlement of that week who has a delivered load of
-- the week not yet on a live line, or a waiting item dated on or before the
-- week's pay day. Drivers without terms are left out (payroll_unsettled
-- names them). Returns the new settlements. Builds of one room queue on an
-- advisory lock.
create or replace function public.settlement_build(p_org uuid, p_week_start date)
returns table (settlement_id uuid, driver_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  d record;
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
  v_id uuid;
begin
  if public.verified_uid() is null or p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not (p_org in (select public.edit_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 2 or p_week_start > public.room_today(p_org) then
    raise exception 'week_invalid';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payroll:' || p_org::text, 0));
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  for d in
    select dr.id, t.pay_method
      from public.drivers dr
      join public.driver_pay_terms t on t.organization_id = dr.organization_id and t.driver_id = dr.id
     where dr.organization_id = p_org
       and not exists (select 1 from public.driver_settlements x
                        where x.organization_id = p_org and x.driver_id = dr.id and x.week_start = p_week_start and x.status <> 'void')
       and (exists (select 1 from public.loads l
                     where l.organization_id = p_org and l.driver_id = dr.id and l.status = 'delivered' and l.archived_at is null
                       and l.delivered_at >= v_from and l.delivered_at < v_to
                       and not exists (select 1 from public.driver_settlement_lines x where x.load_id = l.id and x.is_live))
            or exists (select 1 from public.driver_pay_items i
                        where i.organization_id = p_org and i.driver_id = dr.id and i.settlement_id is null
                          and i.archived_at is null and i.item_on <= p_week_start + 10))
     order by dr.driver_number, dr.id
  loop
    insert into public.driver_settlements (organization_id, driver_id, week_start, week_end, pay_on, pay_method, created_by)
    values (p_org, d.id, p_week_start, p_week_start + 6, p_week_start + 10, d.pay_method, public.verified_uid())
    returning id into v_id;
    perform public.settlement_fill(v_id);
    settlement_id := v_id;
    driver_id := d.id;
    return next;
  end loop;
end;
$$;

-- A draft's lines again from the driver's current terms (not_draft
-- otherwise; no_pay_terms when they are gone): settlement_fill keeps the
-- items on it and takes newly waiting ones.
create or replace function public.settlement_recalculate(p_org uuid, p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status <> 'draft' then
    raise exception 'not_draft';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('payroll:' || p_org::text, 0));
  perform public.settlement_fill(v.id);
end;
$$;

-- A one-off line on a draft: the item is created on the settlement and its
-- line added last. Refuses not_draft, invalid_choice (kind), invalid_input
-- (no day, an amount outside 1..100000000 cents, a note over 200
-- characters, a load not of the room). Returns the item.
create or replace function public.settlement_add_item(
  p_org uuid,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_kind text,
  p_item_on date,
  p_amount_cents bigint,
  p_note text default null,
  p_load_id uuid default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_item uuid;
  v_seq int;
  v_load_number text;
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status <> 'draft' then
    raise exception 'not_draft';
  end if;
  if p_kind is null or p_kind not in ('advance', 'fine', 'deduction', 'reimbursement', 'bonus', 'escrow_refund') then
    raise exception 'invalid_choice';
  end if;
  if p_item_on is null or p_amount_cents is null or p_amount_cents < 1 or p_amount_cents > 100000000
     or pg_catalog.length(v_note) > 200 then
    raise exception 'invalid_input';
  end if;
  if p_load_id is not null then
    select l.load_number into v_load_number from public.loads l where l.organization_id = p_org and l.id = p_load_id;
    if v_load_number is null then
      raise exception 'invalid_input';
    end if;
  end if;
  insert into public.driver_pay_items (organization_id, driver_id, kind, item_on, amount_cents, note, load_id, settlement_id, created_by)
  values (p_org, v.driver_id, p_kind, p_item_on, p_amount_cents, v_note, p_load_id, v.id, public.verified_uid())
  returning id into v_item;
  select coalesce(pg_catalog.max(x.sequence), 0) + 1 into v_seq from public.driver_settlement_lines x where x.settlement_id = v.id;
  insert into public.driver_settlement_lines (organization_id, settlement_id, sequence, kind, pay_item_id, load_number, description, amount_cents)
  values (p_org, v.id, v_seq, p_kind, v_item, v_load_number, v_note,
          case when p_kind in ('advance', 'fine', 'deduction') then -p_amount_cents else p_amount_cents end);
  perform public.settlement_refresh_totals(v.id);
  return v_item;
end;
$$;

-- Takes a one-off line off a draft: the line goes, the item waits for the
-- next settlement again. Refuses not_draft, not_found (an item not on it).
create or replace function public.settlement_remove_item(p_org uuid, p_id uuid, p_expected_updated_at timestamptz, p_item_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status <> 'draft' then
    raise exception 'not_draft';
  end if;
  if p_item_id is null or not exists (select 1 from public.driver_pay_items i where i.organization_id = p_org and i.id = p_item_id and i.settlement_id = v.id) then
    raise exception 'not_found';
  end if;
  delete from public.driver_settlement_lines x where x.settlement_id = v.id and x.pay_item_id = p_item_id;
  update public.driver_pay_items i set settlement_id = null where i.id = p_item_id;
  perform public.settlement_refresh_totals(v.id);
end;
$$;

-- draft → approved (approve in status-machine.ts): not_draft, then
-- week_not_ended while the week's Monday is today or later in the room's zone.
create or replace function public.settlement_approve(p_org uuid, p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status <> 'draft' then
    raise exception 'not_draft';
  end if;
  if v.week_end >= public.room_today(p_org) then
    raise exception 'week_not_ended';
  end if;
  update public.driver_settlements s
     set status = 'approved', approved_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), approved_by = public.verified_uid()
   where s.id = v.id;
end;
$$;

-- approved → paid (markPaid in status-machine.ts): not_approved, then
-- paid_date_invalid (no day, after today in the room's zone, or not after the
-- week's Monday), invalid_choice (method), invalid_input (a reference over
-- 100 characters).
create or replace function public.settlement_mark_paid(
  p_org uuid,
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_paid_on date,
  p_method text,
  p_reference text default null
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
  v_ref text := nullif(pg_catalog.btrim(coalesce(p_reference, '')), '');
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status <> 'approved' then
    raise exception 'not_approved';
  end if;
  if p_paid_on is null or p_paid_on > public.room_today(p_org) or p_paid_on <= v.week_end then
    raise exception 'paid_date_invalid';
  end if;
  if p_method is null or p_method not in ('ach', 'check', 'cash', 'other') then
    raise exception 'invalid_choice';
  end if;
  if pg_catalog.length(v_ref) > 100 then
    raise exception 'invalid_input';
  end if;
  update public.driver_settlements s
     set status = 'paid', paid_on = p_paid_on, payment_method = p_method, payment_reference = v_ref,
         paid_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), paid_by = public.verified_uid()
   where s.id = v.id;
end;
$$;

-- The sheet was sent to the driver (markSent in status-machine.ts):
-- not_approved for a draft or void one, already_sent the second time.
create or replace function public.settlement_mark_sent(p_org uuid, p_id uuid, p_expected_updated_at timestamptz)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status not in ('approved', 'paid') then
    raise exception 'not_approved';
  end if;
  if v.sent_at is not null then
    raise exception 'already_sent';
  end if;
  update public.driver_settlements s
     set sent_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), sent_by = public.verified_uid()
   where s.id = v.id;
end;
$$;

-- Void with a note (voidSettlement in status-machine.ts): cannot_void when
-- void already, then note_required (blank), note_too_long (over 500). The
-- lines stay (not live), so its loads may be paid again; its items wait again.
create or replace function public.settlement_void(p_org uuid, p_id uuid, p_expected_updated_at timestamptz, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v public.driver_settlements;
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
begin
  v := public.lock_settlement(p_org, p_id, p_expected_updated_at);
  if v.status = 'void' then
    raise exception 'cannot_void';
  end if;
  if v_note is null then
    raise exception 'note_required';
  end if;
  if pg_catalog.length(v_note) > 500 then
    raise exception 'note_too_long';
  end if;
  update public.driver_settlement_lines x set is_live = false where x.settlement_id = v.id;
  update public.driver_pay_items i set settlement_id = null where i.organization_id = p_org and i.settlement_id = v.id;
  update public.driver_settlements s
     set status = 'void', voided_at = pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp()), void_note = v_note, voided_by = public.verified_uid()
   where s.id = v.id;
end;
$$;

revoke all on function public.lock_settlement(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.settlement_build(uuid, date) from public, anon, authenticated;
revoke all on function public.settlement_recalculate(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.settlement_add_item(uuid, uuid, timestamptz, text, date, bigint, text, uuid) from public, anon, authenticated;
revoke all on function public.settlement_remove_item(uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.settlement_approve(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.settlement_mark_paid(uuid, uuid, timestamptz, date, text, text) from public, anon, authenticated;
revoke all on function public.settlement_mark_sent(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.settlement_void(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.settlement_build(uuid, date) to authenticated;
grant execute on function public.settlement_recalculate(uuid, uuid, timestamptz) to authenticated;
grant execute on function public.settlement_add_item(uuid, uuid, timestamptz, text, date, bigint, text, uuid) to authenticated;
grant execute on function public.settlement_remove_item(uuid, uuid, timestamptz, uuid) to authenticated;
grant execute on function public.settlement_approve(uuid, uuid, timestamptz) to authenticated;
grant execute on function public.settlement_mark_paid(uuid, uuid, timestamptz, date, text, text) to authenticated;
grant execute on function public.settlement_mark_sent(uuid, uuid, timestamptz) to authenticated;
grant execute on function public.settlement_void(uuid, uuid, timestamptz, text) to authenticated;

-- ── 8. Reads ───────────────────────────────────────────────────────────────

-- A driver's escrow balance for his card (payroll:view in p_org, else forbidden).
create or replace function public.driver_escrow_balance(p_org uuid, p_driver_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public.escrow_balance_of(p_org, p_driver_id, null);
end;
$$;

-- The drivers of the week starting p_week_start with something to pay and
-- no live settlement of that week (payroll:view in p_org, else forbidden):
-- delivered loads not on a live line, waiting items dated on or before the
-- pay day; has_terms false shows "No pay terms". By driver number.
create or replace function public.payroll_unsettled(p_org uuid, p_week_start date)
returns table (driver_id uuid, driver_number text, driver_name text, driver_type text, has_terms boolean, loads_count int, items_count int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_from timestamptz;
  v_to timestamptz;
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_week_start is null or extract(isodow from p_week_start) <> 2 then
    raise exception 'week_invalid';
  end if;
  select o.timezone into v_tz from public.organizations o where o.id = p_org;
  v_from := (p_week_start::timestamp) at time zone v_tz;
  v_to := ((p_week_start + 7)::timestamp) at time zone v_tz;
  return query
    select x.id, x.driver_number, x.driver_name, x.driver_type, x.has_terms, x.loads_count, x.items_count
      from (
        select dr.id, dr.driver_number, pg_catalog.concat_ws(' ', dr.first_name, dr.last_name) as driver_name, dr.driver_type,
               exists (select 1 from public.driver_pay_terms t where t.organization_id = p_org and t.driver_id = dr.id) as has_terms,
               (select pg_catalog.count(*)::int from public.loads l
                 where l.organization_id = p_org and l.driver_id = dr.id and l.status = 'delivered' and l.archived_at is null
                   and l.delivered_at >= v_from and l.delivered_at < v_to
                   and not exists (select 1 from public.driver_settlement_lines z where z.load_id = l.id and z.is_live)) as loads_count,
               (select pg_catalog.count(*)::int from public.driver_pay_items i
                 where i.organization_id = p_org and i.driver_id = dr.id and i.settlement_id is null
                   and i.archived_at is null and i.item_on <= p_week_start + 10) as items_count
          from public.drivers dr
         where dr.organization_id = p_org
           and not exists (select 1 from public.driver_settlements s
                            where s.organization_id = p_org and s.driver_id = dr.id and s.week_start = p_week_start and s.status <> 'void')
      ) x
     where x.loads_count > 0 or x.items_count > 0
     order by x.driver_number, x.id
     limit 1000;
end;
$$;

-- A driver's latest delivered or cancelled loads (number and route) for the
-- one-off form's load picker (payroll:view in p_org, else forbidden): a
-- payroll user may not have the loads right. Newest first, at most 50.
create or replace function public.payroll_load_options(p_org uuid, p_driver_id uuid)
returns table (id uuid, load_number text, status text, route text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_org is null or not (p_org in (select public.module_org_ids('payroll'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select l.id, l.load_number, l.status,
           coalesce(nullif((select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
                              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
                             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'pickup'
                             order by st.sequence limit 1), ''), '—')
           || ' → ' ||
           coalesce(nullif((select pg_catalog.concat_ws(', ', p.city, p.state) from public.load_stops st
                              join public.places p on p.organization_id = st.organization_id and p.id = st.place_id
                             where st.organization_id = l.organization_id and st.load_id = l.id and st.stop_type = 'delivery'
                             order by st.sequence desc limit 1), ''), '—')
      from public.loads l
     where l.organization_id = p_org and l.driver_id = p_driver_id and l.archived_at is null
       and l.status in ('delivered', 'cancelled')
     order by coalesce(l.delivered_at, l.cancelled_at) desc, l.load_number desc, l.id
     limit 50;
end;
$$;

revoke all on function public.driver_escrow_balance(uuid, uuid) from public, anon, authenticated;
revoke all on function public.payroll_unsettled(uuid, date) from public, anon, authenticated;
revoke all on function public.payroll_load_options(uuid, uuid) from public, anon, authenticated;
grant execute on function public.driver_escrow_balance(uuid, uuid) to authenticated;
grant execute on function public.payroll_unsettled(uuid, date) to authenticated;
grant execute on function public.payroll_load_options(uuid, uuid) to authenticated;

-- ── 9. Views ───────────────────────────────────────────────────────────────
-- Owner rights on purpose, each its own room gate (as the views of 0013): a
-- payroll user may not have the drivers or loads right, yet sees the
-- driver's number, name and type, and an item's load number. Every join is
-- on (organization_id, id); security_barrier keeps a caller's filters after
-- the gate.

create view public.driver_settlement_list with (security_invoker = false, security_barrier = true) as
select
  s.id,
  s.organization_id,
  s.settlement_number,
  s.driver_id,
  d.driver_number,
  pg_catalog.concat_ws(' ', d.first_name, d.last_name) as driver_name,
  d.driver_type,
  s.week_start,
  s.week_end,
  s.pay_on,
  s.status,
  s.pay_method,
  s.loads_count,
  s.loaded_mi,
  s.empty_mi,
  s.linehaul_cents,
  s.fuel_surcharge_cents,
  s.detention_cents,
  s.gross_cents,
  s.adjustments_cents,
  s.earnings_cents,
  s.deductions_cents,
  s.net_cents,
  s.approved_at,
  s.paid_on,
  s.payment_method,
  s.payment_reference,
  s.paid_at,
  s.sent_at,
  s.voided_at,
  s.void_note,
  s.created_at,
  s.updated_at,
  pg_catalog.array_position(array['draft', 'approved', 'paid', 'void']::text[], s.status) as status_rank
from public.driver_settlements s
join public.drivers d on d.organization_id = s.organization_id and d.id = s.driver_id
where s.organization_id in (select public.module_org_ids('payroll'));

create view public.driver_pay_item_list with (security_invoker = false, security_barrier = true) as
select
  i.id,
  i.organization_id,
  i.driver_id,
  i.kind,
  i.item_on,
  i.amount_cents,
  i.note,
  i.load_id,
  l.load_number,
  i.settlement_id,
  s.settlement_number,
  i.archived_at,
  i.created_at,
  i.updated_at
from public.driver_pay_items i
left join public.loads l on l.organization_id = i.organization_id and l.id = i.load_id
left join public.driver_settlements s on s.organization_id = i.organization_id and s.id = i.settlement_id
where i.organization_id in (select public.module_org_ids('payroll'));

revoke all on table public.driver_settlement_list, public.driver_pay_item_list from public, anon, authenticated;
grant select on table public.driver_settlement_list, public.driver_pay_item_list to authenticated;
grant select on table public.driver_settlement_list, public.driver_pay_item_list to service_role;

-- ── 10. Self-tests inside this transaction ─────────────────────────────────

do $$
declare
  t text;
  r text;
  v_org uuid;
  v_driver uuid;
  v_failed boolean;
begin
  foreach t in array array['public.settlement_number_counters', 'public.driver_pay_terms', 'public.driver_settlements',
                           'public.driver_pay_items', 'public.driver_settlement_lines',
                           'public.driver_settlement_list', 'public.driver_pay_item_list'] loop
    if has_table_privilege('anon', t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception '0015: anon has a privilege on %', t;
    end if;
    if has_table_privilege('authenticated', t, 'delete,truncate,references,trigger') then
      raise exception '0015: authenticated may delete, truncate, reference or trigger on %', t;
    end if;
  end loop;
  foreach t in array array['public.driver_settlements', 'public.driver_settlement_lines', 'public.driver_settlement_list', 'public.driver_pay_item_list'] loop
    if has_table_privilege('authenticated', t, 'insert,update') or has_any_column_privilege('authenticated', t, 'insert,update') then
      raise exception '0015: authenticated may write %', t;
    end if;
  end loop;
  if has_table_privilege('authenticated', 'public.settlement_number_counters', 'select,insert,update,delete')
     or has_any_column_privilege('authenticated', 'public.settlement_number_counters', 'select,insert,update') then
    raise exception '0015: authenticated has a privilege on settlement_number_counters';
  end if;
  foreach r in array array['settlement_id', 'organization_id', 'driver_id', 'created_by', 'created_at', 'updated_at', 'id'] loop
    if has_column_privilege('authenticated', 'public.driver_pay_items', r, 'update') then
      raise exception '0015: authenticated may update driver_pay_items.%', r;
    end if;
  end loop;
  if has_column_privilege('authenticated', 'public.driver_pay_items', 'settlement_id', 'insert') then
    raise exception '0015: authenticated may insert driver_pay_items.settlement_id';
  end if;
  foreach r in array array['organization_id', 'driver_id'] loop
    if has_column_privilege('authenticated', 'public.driver_pay_terms', r, 'update') then
      raise exception '0015: authenticated may move pay terms (%)', r;
    end if;
  end loop;

  foreach t in array array['public.settlement_build(uuid, date)', 'public.settlement_recalculate(uuid, uuid, timestamptz)',
                           'public.settlement_add_item(uuid, uuid, timestamptz, text, date, bigint, text, uuid)',
                           'public.settlement_remove_item(uuid, uuid, timestamptz, uuid)', 'public.settlement_approve(uuid, uuid, timestamptz)',
                           'public.settlement_mark_paid(uuid, uuid, timestamptz, date, text, text)', 'public.settlement_mark_sent(uuid, uuid, timestamptz)',
                           'public.settlement_void(uuid, uuid, timestamptz, text)', 'public.driver_escrow_balance(uuid, uuid)',
                           'public.payroll_unsettled(uuid, date)', 'public.payroll_load_options(uuid, uuid)'] loop
    if has_function_privilege('anon', t, 'execute') or not has_function_privilege('authenticated', t, 'execute') then
      raise exception '0015: wrong execute grants on %', t;
    end if;
  end loop;
  foreach t in array array['public.next_settlement_number(uuid, timestamptz)', 'public.assign_settlement_number()', 'public.guard_driver_pay_item()',
                           'public.escrow_balance_of(uuid, uuid, uuid)', 'public.settlement_refresh_totals(uuid)', 'public.settlement_fill(uuid)',
                           'public.lock_settlement(uuid, uuid, timestamptz)'] loop
    if has_function_privilege('anon', t, 'execute') or has_function_privilege('authenticated', t, 'execute') then
      raise exception '0015: a client may execute %', t;
    end if;
  end loop;
  if exists (
    select 1 from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('next_settlement_number', 'assign_settlement_number', 'guard_driver_pay_item', 'escrow_balance_of',
                         'settlement_refresh_totals', 'settlement_fill', 'lock_settlement', 'settlement_build', 'settlement_recalculate',
                         'settlement_add_item', 'settlement_remove_item', 'settlement_approve', 'settlement_mark_paid', 'settlement_mark_sent',
                         'settlement_void', 'driver_escrow_balance', 'payroll_unsettled', 'payroll_load_options')
       and not (p.prosecdef and 'search_path=""' = any (coalesce(p.proconfig, array[]::text[])))
  ) then
    raise exception '0015: a payroll function is not security definer with search_path = ''''';
  end if;
  foreach t in array array['public.driver_settlement_list', 'public.driver_pay_item_list'] loop
    if not exists (
      select 1 from pg_class c
       where c.oid = t::regclass and c.relkind = 'v'
         and 'security_barrier=true' = any (c.reloptions)
         and 'security_invoker=false' = any (c.reloptions)
    ) then
      raise exception '0015: % must be security_invoker=false and security_barrier=true', t;
    end if;
  end loop;

  -- The week: the Tuesday on or before the day (weekStartOf).
  if public.payroll_week_start('2026-11-10') <> '2026-11-10' or public.payroll_week_start('2026-11-16') <> '2026-11-10'
     or public.payroll_week_start('2026-11-15') <> '2026-11-10' or public.payroll_week_start('2026-11-17') <> '2026-11-17'
     or public.payroll_week_start('2026-11-11') <> '2026-11-10' then
    raise exception '0015: payroll_week_start is not the Tuesday on or before the day';
  end if;

  -- Numbers per month of the room's zone.
  insert into public.organizations (name, timezone) values ('0015 self-test', 'America/Chicago') returning id into v_org;
  if public.next_settlement_number(v_org, '2030-12-01T05:59:00Z') <> 'ST-3011-0001'
     or public.next_settlement_number(v_org, '2030-12-01T06:00:00Z') <> 'ST-3012-0001' then
    raise exception '0015: next_settlement_number does not count per month of the room''s zone';
  end if;
  insert into public.drivers (organization_id, driver_number, first_name, last_name) values (v_org, 'ST-1', 'Self', 'Test') returning id into v_driver;
  -- The terms' method check.
  foreach r in array array[
    $q$insert into public.driver_pay_terms (organization_id, driver_id, pay_method) values ('%1$s', '%2$s', 'per_mile')$q$,
    $q$insert into public.driver_pay_terms (organization_id, driver_id, pay_method, loaded_rate_cents, pay_percent) values ('%1$s', '%2$s', 'per_mile', 60, 25)$q$,
    $q$insert into public.driver_pay_terms (organization_id, driver_id, pay_method) values ('%1$s', '%2$s', 'percent')$q$,
    $q$insert into public.driver_pay_terms (organization_id, driver_id, pay_method, pay_percent, detention_share_pct) values ('%1$s', '%2$s', 'percent', 25, 101)$q$,
    $q$insert into public.driver_pay_items (organization_id, driver_id, kind, item_on, amount_cents) values ('%1$s', '%2$s', 'bonus', '2030-01-01', 0)$q$] loop
    begin
      v_failed := false;
      execute pg_catalog.format(r, v_org, v_driver);
    exception when check_violation then
      v_failed := true;
    end;
    if not v_failed then
      raise exception '0015: the check accepted: %', r;
    end if;
  end loop;

  delete from public.drivers where organization_id = v_org;
  delete from public.organizations where id = v_org;
end $$;

commit;
