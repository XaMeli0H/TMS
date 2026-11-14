import "server-only";
import { errorCode } from "@/lib/actions/action-error";
import type { ListPlan } from "@/lib/masterdata/list";
import { EXPORT_CAP, runList } from "@/lib/masterdata/run-list";
import type { LoadTotals } from "./types";

// The footer of /loads: what the grid shows (same plan: tab, filters, search),
// summed over every page. Money in integer cents, miles in integer tenths
// (numeric(10,1)), so the sums never drift like float additions do.

export type { LoadTotals } from "./types";

type TotalsRow = { id: string; linehaul_cents: number; total_cents: number; loaded_mi: number | null };

function add(total: number, n: number): number {
  const sum = total + n;
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(sum)) throw new RangeError("Load totals are not exact");
  return sum;
}

/** Sums of `plan` in room `organizationId`; `count` is the list's total, already known from the page read. */
export async function loadListTotals(organizationId: string, plan: ListPlan, count: number): Promise<LoadTotals> {
  if (count === 0) return { count, sums: { linehaulCents: 0, totalCents: 0, loadedMi: 0 } };
  if (count > EXPORT_CAP) return { count, sums: null };
  let rows: TotalsRow[];
  try {
    rows = (await runList<TotalsRow>(organizationId, { ...plan, select: "id,linehaul_cents,total_cents,loaded_mi" }, "all")).rows;
  } catch (e) {
    if (errorCode(e) === "too_many_rows") return { count, sums: null };
    throw e;
  }
  let linehaulCents = 0;
  let totalCents = 0;
  let tenths = 0;
  for (const r of rows) {
    linehaulCents = add(linehaulCents, Number(r.linehaul_cents));
    totalCents = add(totalCents, Number(r.total_cents));
    if (r.loaded_mi !== null) tenths = add(tenths, Math.round(Number(r.loaded_mi) * 10));
  }
  return { count, sums: { linehaulCents, totalCents, loadedMi: tenths / 10 } };
}
