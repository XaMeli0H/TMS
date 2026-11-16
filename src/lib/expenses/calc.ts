// The numbers of truck expenses (Phase 11): the price per gallon, the totals
// line of the Expenses tab and the truck card's sums by kind. Money in
// integer cents, gallons in integer thousandths; every ratio is one integer
// division rounded half away from zero (src/lib/reports/metrics.ts). Pure.
import { formatCents } from "@/lib/format/money";
import { divRound } from "@/lib/reports/metrics";
import type { UnitExpenseKind } from "@/types/database";
import { EXPENSE_KINDS } from "./model";

/** Gallons as stored (numeric, three decimals) → thousandths, an integer. */
export function gallonsToThousandths(g: number | string | null): number {
  if (g === null) return 0;
  return Math.round(Number(g) * 1000);
}

/** Cents per gallon: `cents` over `thousandths` of a gallon; null without gallons. */
export function pricePerGallonCents(cents: number, thousandths: number): number | null {
  return thousandths > 0 ? divRound(cents * 1000, thousandths) : null;
}

/** A price per gallon in cents as the screen writes it ("$3.46"); "—" for null. */
export function formatPerGallon(cents: number | null): string {
  return cents === null ? "—" : formatCents(cents);
}

/** Thousandths of a gallon as people read them: "1,250.5" (up to three decimals). */
export function formatGallons(thousandths: number): string {
  return (thousandths / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 });
}

export type ExpenseTotals = {
  count: number;
  amount_cents: number;
  /** Gallons of the rows that have them (fuel and DEF), in thousandths. */
  gallons_milli: number;
  /** Fuel only: its cents and gallons, for the average price per gallon. */
  fuel_cents: number;
  fuel_gallons_milli: number;
};

/** The totals of `rows`: how many, how much, the gallons and the fuel's own sums. */
export function expenseTotals(rows: readonly { kind: UnitExpenseKind; amount_cents: number; gallons: number | string | null }[]): ExpenseTotals {
  const t: ExpenseTotals = { count: 0, amount_cents: 0, gallons_milli: 0, fuel_cents: 0, fuel_gallons_milli: 0 };
  for (const r of rows) {
    const g = gallonsToThousandths(r.gallons);
    t.count += 1;
    t.amount_cents += r.amount_cents;
    t.gallons_milli += g;
    if (r.kind === "fuel") {
      t.fuel_cents += r.amount_cents;
      t.fuel_gallons_milli += g;
    }
  }
  return t;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The totals line: "12 expenses · $4,210.35 · 1,250.5 gal · $3.37/gal fuel" (gallons and price only when there are any). */
export function totalsLine(t: ExpenseTotals): string {
  const parts = [plural(t.count, "expense", "expenses"), formatCents(t.amount_cents)];
  if (t.gallons_milli > 0) parts.push(`${formatGallons(t.gallons_milli)} gal`);
  const ppg = pricePerGallonCents(t.fuel_cents, t.fuel_gallons_milli);
  if (ppg !== null) parts.push(`${formatCents(ppg)}/gal fuel`);
  return parts.join(" · ");
}

/** The truck card's sums by kind, in the kinds' order, the kinds with nothing left out; and the total. */
export function sumsByKind(rows: readonly { kind: UnitExpenseKind; amount_cents: number }[]): { lines: { kind: UnitExpenseKind; label: string; cents: number; count: number }[]; total_cents: number } {
  const lines = EXPENSE_KINDS.map((k) => ({ kind: k.value, label: k.label, cents: 0, count: 0 }));
  let total = 0;
  for (const r of rows) {
    const l = lines.find((x) => x.kind === r.kind);
    if (!l) continue;
    l.cents += r.amount_cents;
    l.count += 1;
    total += r.amount_cents;
  }
  return { lines: lines.filter((l) => l.count > 0), total_cents: total };
}
