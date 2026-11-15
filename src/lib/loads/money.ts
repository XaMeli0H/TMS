// Money of a load, in integer cents (spec 5.5). The total is the sum of the
// charge rows and is never stored (spec 5.6).
import { formatRatePerMile } from "@/lib/format/distance";
import type { ChargeKind } from "@/types/database";

/** Exact sum of whole non-negative cents; a RangeError instead of a total that is not exact. */
function sumCents(amounts: readonly number[]): number {
  let total = 0;
  for (const a of amounts) {
    if (!Number.isSafeInteger(a) || a < 0) throw new RangeError(`Invalid amount in cents: ${a}`);
    total += a;
    if (!Number.isSafeInteger(total)) throw new RangeError("Total in cents is too large");
  }
  return total;
}

/** Every charge of the load. */
export function chargesTotalCents(c: readonly { amount_cents: number }[]): number {
  return sumCents(c.map((x) => x.amount_cents));
}

export function linehaulCents(c: readonly { kind: ChargeKind; amount_cents: number }[]): number {
  return sumCents(c.filter((x) => x.kind === "linehaul").map((x) => x.amount_cents));
}

/** What the rate per mile is figured on: linehaul and fuel surcharge only; detention, lumper, storage and misc never count. */
export function rateBasisCents(c: readonly { kind: ChargeKind; amount_cents: number }[]): number {
  return sumCents(c.filter((x) => x.kind === "linehaul" || x.kind === "fuel_surcharge").map((x) => x.amount_cents));
}

/** (linehaul + fuel surcharge) ÷ loaded miles, e.g. "$2.71/mi"; null without positive loaded miles. */
export function loadRatePerMile(l: { linehaul_cents: number; fuel_surcharge_cents: number; loaded_mi: number | null }): string | null {
  if (l.loaded_mi === null) return null;
  return formatRatePerMile(sumCents([l.linehaul_cents, l.fuel_surcharge_cents]), l.loaded_mi);
}
