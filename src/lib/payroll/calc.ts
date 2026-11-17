// What a driver earns in a week (Phase 10): the lines of a settlement and its
// totals. Every amount is integer cents, rounded to the cent half up on its
// own line; miles have one decimal; percents two; rates per mile are mills
// (thousandths of a dollar, migration 0028). Integer arithmetic only, so
// no float rounding. settlement_fill in migration 0015 applies the same rule
// in the same order; scripts/qa-payroll-parity.ts compares them. Pure.
import type { PayItemKind, PayMethod, SettlementLineKind } from "@/types/database";
import { isDeductionKind, isLoadLineKind } from "./model";

/** The terms the rule reads (a row of driver_pay_terms). */
export interface PayTermsInput {
  pay_method: PayMethod;
  loaded_rate_mills: number | null;
  empty_rate_mills: number | null;
  pay_percent: number | null;
  percent_includes_fuel: boolean;
  detention_share_pct: number;
  escrow_weekly_cents: number;
  escrow_target_cents: number | null;
}

/** A delivered load of the week that no live settlement carries, with the sums of its charges by kind. */
export interface LoadInput {
  id: string;
  load_number: string;
  delivered_at: string;
  loaded_mi: number | null;
  empty_mi: number | null;
  linehaul_cents: number;
  fuel_surcharge_cents: number;
  detention_cents: number;
}

/** A one-off item: on this settlement already (`attached`) or waiting. */
export interface ItemInput {
  id: string;
  kind: PayItemKind;
  item_on: string;
  amount_cents: number;
  created_at: string;
  attached: boolean;
}

/** One line as built: its formula and its signed amount. */
export interface BuiltLine {
  kind: SettlementLineKind;
  load_id: string | null;
  pay_item_id: string | null;
  quantity: number | null;
  rate_mills: number | null;
  pay_percent: number | null;
  base_cents: number | null;
  amount_cents: number;
}

export interface SettlementTotals {
  gross_cents: number;
  adjustments_cents: number;
  earnings_cents: number;
  deductions_cents: number;
  net_cents: number;
}

export interface WeekFigures {
  loads_count: number;
  loaded_mi: number;
  empty_mi: number;
  linehaul_cents: number;
  fuel_surcharge_cents: number;
  detention_cents: number;
}

/** Tenths of a mile of a one-decimal mileage. */
const tenths = (mi: number) => Math.round(mi * 10);
/** Hundredths of a two-decimal percent. */
const hundredths = (pct: number) => Math.round(pct * 100);

/**
 * Miles × a rate per mile in mills (thousandths of a dollar, so $0.625 is
 * 625; owner decision 2026-11-17), to the cent half up: tenths of a mile ×
 * mills is hundredths of a cent, so the pay is round_half_up(tenths × mills /
 * 100). settlement_fill (migration 0028) computes round(miles × mills / 10)
 * on exact numerics, the same value rounded the same way. A rate of whole
 * cents (mills = 10 × cents) gives exactly the cents the rule gave before.
 */
export function milesPay(miles: number | null, rateMills: number): number {
  const t = tenths(miles ?? 0);
  return Math.floor((t * rateMills + 50) / 100);
}

/** `pct` percent of `baseCents`, to the cent half up (base and percent not negative). */
export function percentOf(baseCents: number, pct: number): number {
  return Math.floor((baseCents * hundredths(pct) + 5000) / 10000);
}

/** The signed amount of a one-off item: advance, fine and deduction come off. */
export function itemAmount(kind: PayItemKind, amountCents: number): number {
  return isDeductionKind(kind) ? -amountCents : amountCents;
}

/**
 * The week's escrow contribution: the weekly amount, but no more than what
 * is missing to the target (none at or over it); without a target the whole
 * weekly amount. `balance` is the escrow already held (other settlements not void).
 */
export function escrowContribution(terms: Pick<PayTermsInput, "escrow_weekly_cents" | "escrow_target_cents">, balance: number): number {
  if (terms.escrow_weekly_cents <= 0) return 0;
  if (terms.escrow_target_cents === null) return terms.escrow_weekly_cents;
  return Math.min(terms.escrow_weekly_cents, Math.max(terms.escrow_target_cents - balance, 0));
}

/** The lines of one load: load pay, empty miles (when the terms pay them and there are some), detention (when the share and the charges are above zero). */
export function loadLines(terms: PayTermsInput, load: LoadInput): BuiltLine[] {
  const base = { load_id: load.id, pay_item_id: null, quantity: null, rate_mills: null, pay_percent: null, base_cents: null };
  const out: BuiltLine[] = [];
  if (terms.pay_method === "per_mile") {
    const rate = terms.loaded_rate_mills ?? 0;
    out.push({ ...base, kind: "load_pay", quantity: load.loaded_mi, rate_mills: rate, amount_cents: milesPay(load.loaded_mi, rate) });
  } else {
    const pct = terms.pay_percent ?? 0;
    const b = load.linehaul_cents + (terms.percent_includes_fuel ? load.fuel_surcharge_cents : 0);
    out.push({ ...base, kind: "load_pay", quantity: load.loaded_mi, pay_percent: pct, base_cents: b, amount_cents: percentOf(b, pct) });
  }
  if (terms.empty_rate_mills !== null && (load.empty_mi ?? 0) > 0) {
    out.push({ ...base, kind: "empty_miles", quantity: load.empty_mi, rate_mills: terms.empty_rate_mills, amount_cents: milesPay(load.empty_mi, terms.empty_rate_mills) });
  }
  if (terms.detention_share_pct > 0 && load.detention_cents > 0) {
    out.push({
      ...base,
      kind: "detention",
      pay_percent: terms.detention_share_pct,
      base_cents: load.detention_cents,
      amount_cents: percentOf(load.detention_cents, terms.detention_share_pct),
    });
  }
  return out;
}

/** Instants compared as instants, then as written (microseconds), so the order matches the database's. */
function byInstant(a: string, b: string): number {
  const d = Date.parse(a) - Date.parse(b);
  return d !== 0 ? d : a < b ? -1 : a > b ? 1 : 0;
}
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The totals of a settlement's lines: gross (the loads' lines), adjustments (the rest), earnings (plus), deductions (minus, positive), net. */
export function settlementTotals(lines: readonly { kind: SettlementLineKind; amount_cents: number }[]): SettlementTotals {
  let gross = 0;
  let adjustments = 0;
  let earnings = 0;
  let deductions = 0;
  for (const l of lines) {
    if (isLoadLineKind(l.kind)) gross += l.amount_cents;
    else adjustments += l.amount_cents;
    if (l.amount_cents > 0) earnings += l.amount_cents;
    else deductions -= l.amount_cents;
  }
  return { gross_cents: gross, adjustments_cents: adjustments, earnings_cents: earnings, deductions_cents: deductions, net_cents: gross + adjustments };
}

/**
 * A settlement's lines and figures, as settlement_fill builds them: the
 * loads by delivery time, then number, then id (each: load pay, empty miles,
 * detention); then escrow; then the items already on it and the waiting
 * ones dated on or before `payOn`, by day, entry time, id.
 */
export function buildSettlement(input: {
  terms: PayTermsInput;
  loads: readonly LoadInput[];
  items: readonly ItemInput[];
  escrowBalance: number;
  payOn: string;
}): { lines: BuiltLine[]; totals: SettlementTotals; figures: WeekFigures } {
  const loads = [...input.loads].sort((a, b) => byInstant(a.delivered_at, b.delivered_at) || byText(a.load_number, b.load_number) || byText(a.id, b.id));
  const lines: BuiltLine[] = [];
  let loadedTenths = 0;
  let emptyTenths = 0;
  const figures: WeekFigures = { loads_count: 0, loaded_mi: 0, empty_mi: 0, linehaul_cents: 0, fuel_surcharge_cents: 0, detention_cents: 0 };
  for (const l of loads) {
    lines.push(...loadLines(input.terms, l));
    figures.loads_count += 1;
    loadedTenths += tenths(l.loaded_mi ?? 0);
    emptyTenths += tenths(l.empty_mi ?? 0);
    figures.linehaul_cents += l.linehaul_cents;
    figures.fuel_surcharge_cents += l.fuel_surcharge_cents;
    figures.detention_cents += l.detention_cents;
  }
  figures.loaded_mi = loadedTenths / 10;
  figures.empty_mi = emptyTenths / 10;
  const escrow = escrowContribution(input.terms, input.escrowBalance);
  if (escrow > 0) {
    lines.push({ kind: "escrow", load_id: null, pay_item_id: null, quantity: null, rate_mills: null, pay_percent: null, base_cents: input.escrowBalance, amount_cents: -escrow });
  }
  const items = input.items
    .filter((i) => i.attached || i.item_on <= input.payOn)
    .sort((a, b) => byText(a.item_on, b.item_on) || byInstant(a.created_at, b.created_at) || byText(a.id, b.id));
  for (const i of items) {
    lines.push({ kind: i.kind, load_id: null, pay_item_id: i.id, quantity: null, rate_mills: null, pay_percent: null, base_cents: null, amount_cents: itemAmount(i.kind, i.amount_cents) });
  }
  return { lines, totals: settlementTotals(lines), figures };
}

/**
 * The most an escrow refund may be now (QA MON-2): the driver's escrow
 * balance (his escrow and refund lines in settlements not void, a draft's
 * included) less the refunds already waiting for a settlement; never below
 * zero. The database guard (migration 0024) states the same rule.
 */
export function escrowRefundRoom(balance: number, waitingRefunds: number): number {
  return Math.max(balance - waitingRefunds, 0);
}

/** The escrow balance of a driver from his lines: minus the escrow and escrow refund lines of settlements that are not void. */
export function escrowBalance(lines: readonly { kind: SettlementLineKind; amount_cents: number; status: string }[]): number {
  let sum = 0;
  for (const l of lines) if (l.status !== "void" && (l.kind === "escrow" || l.kind === "escrow_refund")) sum += l.amount_cents;
  return -sum;
}

/** The screen's per-week figures of a settlement: effective cents per mile (gross over all miles), loaded and empty shares in percent. */
export function mileFigures(s: { gross_cents: number; loaded_mi: number; empty_mi: number }): { centsPerMile: number | null; loadedPct: number | null; emptyPct: number | null } {
  const total = tenths(s.loaded_mi) + tenths(s.empty_mi);
  if (total === 0) return { centsPerMile: null, loadedPct: null, emptyPct: null };
  const loadedPct = Math.round((tenths(s.loaded_mi) * 1000) / total) / 10;
  return { centsPerMile: Math.round((s.gross_cents * 10) / total), loadedPct, emptyPct: Math.round((1000 - loadedPct * 10)) / 10 };
}
