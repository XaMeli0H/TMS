-- Migration 0024 (fix/money): rules the money screens' QA pass found missing.
-- Applied on top of 0001–0023 on a database that already holds data: nothing
-- here rewrites a row, and no earlier migration is edited.
--
-- 1. Payroll one-off amounts (driver_pay_items), QA MON-2 and MON-3: a new
--    guard trigger, before insert and before an update of the kind, day,
--    amount or driver, for client writes (role authenticated, as
--    sync_load_assignment in 0008; settlement_add_item runs inside a client's
--    call and is checked too). The service key's writes (the seed, the parity
--    and RLS scripts with their fixed weeks) are trusted as before:
--    * the day's window (item_date_out_of_window). A waiting amount (no
--      settlement) is taken by the driver's first settlement paid on or after
--      its day, so its day picks the week: from a year before today (the
--      room's zone) to 31 days after the end of the current payroll week. An
--      amount put on a draft (settlement_add_item) belongs to that settlement:
--      from a year before the end of its week to 31 days after it. An update
--      that keeps the day is not checked again.
--    * an escrow refund is at most the driver's escrow balance (his escrow and
--      refund lines in settlements not void, a draft's included:
--      escrow_balance_of) less the refunds already waiting
--      (escrow_refund_over_balance), under a per-driver transaction lock so two
--      refunds at once cannot both pass.
--    src/lib/payroll/week.ts itemDateWindow and calc.ts escrowRefundRoom state
--    the same rules; scripts/qa-payroll-parity.ts compares them.
--    The functions only move settlement_id (settlement_fill, the seed): that
--    update does not fire the guard.
-- 2. Pay terms (driver_pay_terms), QA MON-7: per mile pays a loaded rate above
--    zero; an escrow target needs a weekly amount no larger than it. Added
--    NOT VALID (enforced on every insert and update from now on) and validated
--    only when no existing row breaks them, so the migration never fails on a
--    production row; a row that breaks one is reported (NOTICE) and must be
--    corrected before its next edit is accepted.
-- 3. Truck expenses (unit_expenses), QA MON-3: a new day is at most 5 years
--    before today in the room's zone (expense_date_too_old), next to the
--    existing date_in_future; an edit that keeps the day passes, as before.
--    src/lib/expenses/form.ts EXPENSE_YEARS_BACK states the same.
--
-- Codes (P0001, the code as the message): item_date_out_of_window,
-- escrow_refund_over_balance (src/lib/payroll/db-errors.ts),
-- expense_date_too_old (src/lib/expenses/db-errors.ts).

begin;

-- ── 1. Payroll one-off amounts ─────────────────────────────────────────────

create or replace function public.guard_driver_pay_item_values()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date;
  v_end date;
  v_from date;
  v_to date;
  v_waiting bigint;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return new;
  end if;
  if tg_op = 'INSERT' or new.item_on is distinct from old.item_on then
    if new.settlement_id is null then
      v_today := public.room_today(new.organization_id);
      v_from := (v_today - interval '1 year')::date;
      v_to := public.payroll_week_start(v_today) + 6 + 31;
    else
      select s.week_start + 6 into v_end
        from public.driver_settlements s
       where s.organization_id = new.organization_id and s.id = new.settlement_id;
      v_from := (v_end - interval '1 year')::date;
      v_to := v_end + 31;
    end if;
    if new.item_on < v_from or new.item_on > v_to then
      raise exception 'item_date_out_of_window';
    end if;
  end if;

  if new.kind = 'escrow_refund' and new.archived_at is null
     and (tg_op = 'INSERT' or (new.kind, new.amount_cents, new.driver_id) is distinct from (old.kind, old.amount_cents, old.driver_id)) then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('escrow_refund:' || new.driver_id::text, 0));
    select coalesce(pg_catalog.sum(i.amount_cents), 0)::bigint into v_waiting
      from public.driver_pay_items i
     where i.organization_id = new.organization_id and i.driver_id = new.driver_id
       and i.kind = 'escrow_refund' and i.settlement_id is null and i.archived_at is null
       and (tg_op = 'INSERT' or i.id <> new.id);
    if new.amount_cents > public.escrow_balance_of(new.organization_id, new.driver_id, null) - v_waiting then
      raise exception 'escrow_refund_over_balance';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_driver_pay_item_values() from public, anon, authenticated;

-- After driver_pay_items_guard (triggers fire by name): an item a settlement
-- took still answers item_in_settlement first.
create trigger driver_pay_items_values_guard
  before insert or update of kind, item_on, amount_cents, driver_id on public.driver_pay_items
  for each row execute function public.guard_driver_pay_item_values();

-- ── 2. Pay terms ───────────────────────────────────────────────────────────

alter table public.driver_pay_terms
  add constraint driver_pay_terms_loaded_rate_positive
  check (pay_method <> 'per_mile' or loaded_rate_cents > 0) not valid;

alter table public.driver_pay_terms
  add constraint driver_pay_terms_escrow_weekly
  check (escrow_target_cents is null or (escrow_weekly_cents > 0 and escrow_weekly_cents <= escrow_target_cents)) not valid;

do $$
declare
  v_bad int;
begin
  select pg_catalog.count(*) into v_bad from public.driver_pay_terms where not (pay_method <> 'per_mile' or loaded_rate_cents > 0);
  if v_bad = 0 then
    alter table public.driver_pay_terms validate constraint driver_pay_terms_loaded_rate_positive;
  else
    raise notice '0024: % pay terms pay $0.00 a loaded mile; driver_pay_terms_loaded_rate_positive stays NOT VALID until they are corrected', v_bad;
  end if;
  select pg_catalog.count(*) into v_bad from public.driver_pay_terms
   where not (escrow_target_cents is null or (escrow_weekly_cents > 0 and escrow_weekly_cents <= escrow_target_cents));
  if v_bad = 0 then
    alter table public.driver_pay_terms validate constraint driver_pay_terms_escrow_weekly;
  else
    raise notice '0024: % pay terms have an escrow target without a weekly amount up to it; driver_pay_terms_escrow_weekly stays NOT VALID until they are corrected', v_bad;
  end if;
end;
$$;

-- ── 3. Truck expenses ──────────────────────────────────────────────────────

-- Before insert or update on unit_expenses: an archived expense is closed
-- (expense_archived); a new day is not after today in the room's zone
-- (date_in_future) nor more than 5 years before it (expense_date_too_old);
-- an edit that keeps the day passes, whatever the day.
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
    -- Client writes only (as the payroll rules above): the service key's fixtures and imports of older history are trusted.
    if pg_catalog.current_setting('role', true) = 'authenticated' and new.occurred_on < (v_today - interval '5 years')::date then
      raise exception 'expense_date_too_old';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_unit_expense() from public, anon, authenticated;

-- ── 4. Checks of this migration ────────────────────────────────────────────

do $$
begin
  if has_function_privilege('authenticated', 'public.guard_driver_pay_item_values()', 'execute')
     or has_function_privilege('anon', 'public.guard_driver_pay_item_values()', 'execute') then
    raise exception '0024: a client may execute guard_driver_pay_item_values';
  end if;
  if not exists (select 1 from pg_catalog.pg_trigger where tgname = 'driver_pay_items_values_guard' and not tgisinternal) then
    raise exception '0024: driver_pay_items_values_guard is missing';
  end if;
end;
$$;

commit;
