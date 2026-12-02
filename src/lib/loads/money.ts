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

/** What the rate per mile is figured on (0047): every approved charge but lumper, which is paid back to the warehouse. */
export function rateBasisCents(c: readonly { kind: ChargeKind; amount_cents: number }[]): number {
  return sumCents(c.filter((x) => x.kind !== "lumper").map((x) => x.amount_cents));
}

/** Rate basis (rateBasisCents) ÷ loaded miles, e.g. "$2.71/mi"; null without positive loaded miles. */
export function loadRatePerMile(l: { rate_cents: number; loaded_mi: number | null }): string | null {
  if (l.loaded_mi === null) return null;
  return formatRatePerMile(sumCents([l.rate_cents]), l.loaded_mi);
}

export interface RpmInput {
  /** What the rate per mile is figured on (rateBasisCents). */
  rate_cents: number;
  loaded_mi: number | null;
  empty_mi: number | null;
  actual_loaded_mi: number | null;
  actual_empty_mi: number | null;
}

export interface Rpm {
  /** Rate ÷ loaded miles, e.g. "$2.38/mi". */
  loaded: string | null;
  loadedActual: boolean;
  /** Rate ÷ (loaded + empty) miles. */
  allMile: string | null;
  allMileActual: boolean;
  totalMi: number | null;
  totalActual: boolean;
}

/**
 * Rate per loaded mile and per all miles. Each mile value is the actual one
 * when present, else the planned one; a flag is true only when every value it
 * used is actual. A missing empty counts as 0 only when both empties are null.
 */
export function loadRpm(i: RpmInput): Rpm {
  const loaded = i.actual_loaded_mi ?? i.loaded_mi;
  const loadedActual = i.actual_loaded_mi !== null;
  const emptyKnown = i.actual_empty_mi ?? i.empty_mi;
  const emptyActual = i.actual_empty_mi !== null;
  if (loaded === null) return { loaded: null, loadedActual: false, allMile: null, allMileActual: false, totalMi: null, totalActual: false };
  const totalMi = Math.round((loaded + (emptyKnown ?? 0)) * 10) / 10;
  const both = loadedActual && emptyActual;
  return {
    loaded: formatRatePerMile(i.rate_cents, loaded),
    loadedActual,
    allMile: formatRatePerMile(i.rate_cents, totalMi),
    allMileActual: both,
    totalMi,
    totalActual: both,
  };
}
