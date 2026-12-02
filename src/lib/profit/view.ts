// The estimated profit of a load or a trip as the screens show it (0047, spec
// section F). The database computes it (load_profit); here are only the lines
// and who may see them. An unknown profit is null, never zero. Pure.
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { LoadProfitRow } from "@/types/database";

export type ProfitLine = { label: string; cents: number | null; note: string | null };

export const PROFIT_LABEL = "Estimated profit";

const MISSING: Record<NonNullable<LoadProfitRow["missing"]>, string> = {
  truck: "No truck or driver",
  miles: "No loaded miles",
  pay_terms: "No pay terms",
  expenses: "No expense data",
};

/** Profit reveals pay, so it needs both reports view and payroll view; load_profit checks the same. */
export function canSeeProfit(s: Parameters<typeof hasModuleAccess>[0]): boolean {
  return hasModuleAccess(s, "reports", "view") && hasModuleAccess(s, "payroll", "view");
}

/** The parts as they are subtracted, then the profit. A part that is zero gets no line. */
export function profitLines(r: LoadProfitRow): ProfitLine[] {
  const minus = (label: string, cents: number | null, note: string | null): ProfitLine[] =>
    cents === 0 ? [] : [{ label, cents: cents === null ? null : -cents, note }];
  return [
    { label: "Approved charges", cents: r.revenue_cents, note: null },
    ...minus("Lumper", r.lumper_cents, null),
    ...minus("Driver pay", r.driver_pay_cents, r.driver_pay_cents === null ? null : r.driver_pay_settled ? "from settlement" : "from pay terms"),
    ...minus("Commission", r.commission_cents, null),
    ...minus("Truck costs", r.truck_cost_cents, r.cost_source === "fleet" ? "fleet average" : r.missing === "expenses" ? MISSING.expenses : null),
    { label: PROFIT_LABEL, cents: r.profit_cents, note: r.missing === null ? null : MISSING[r.missing] },
  ];
}

/** The trip's profit; null when any of its loads has no row or no known profit. */
export function tripProfit(rows: readonly LoadProfitRow[], loadIds: readonly string[]): number | null {
  if (loadIds.length === 0) return null;
  const by = new Map(rows.map((r) => [r.load_id, r.profit_cents]));
  let sum = 0;
  for (const id of loadIds) {
    const cents = by.get(id) ?? null;
    if (cents === null) return null;
    sum += cents;
  }
  return sum;
}
