// Money is integer cents everywhere (spec 5.5). These are the only conversions
// between cents and what a person reads or types.

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const USD_WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });

/**
 * 650000 → "$6,500.00". With `{ cents: "if_any" }` an amount is never rounded:
 * whole dollars without decimals ("$1,850"), anything else with its cents
 * ("$900.50") — for the loads list and its footer. With `{ cents: false }` →
 * "$6,500", rounded to the dollar with halves away from zero, so -$6,500.50 →
 * "-$6,501" like $6,500.50 → "$6,501" (headline figures only, never a list).
 */
export function formatCents(cents: number, opts: { cents?: boolean | "if_any" } = {}): string {
  if (opts.cents === "if_any") return cents % 100 === 0 ? USD_WHOLE.format(cents === 0 ? 0 : cents / 100) : USD.format(cents / 100);
  if (opts.cents !== false) return USD.format(cents / 100);
  const dollars = Math.sign(cents) * Math.round(Math.abs(cents) / 100);
  return USD_WHOLE.format(dollars === 0 ? 0 : dollars);
}

/** Dollars with optional `$`, comma grouping (the first group starting with 1–9: "0,500" is refused) and up to two decimals. */
const DOLLARS = /^\$?([1-9]\d{0,2}(?:,\d{3})+|\d+)?(?:\.(\d{0,2}))?$/;

/**
 * "6,500.5" → 650050. Null for anything that is not a non-negative dollar
 * amount with at most two decimals. String arithmetic, so no float rounding.
 */
export function parseDollarsToCents(input: string): number | null {
  const m = DOLLARS.exec(input.trim());
  if (!m) return null;
  const [, whole, frac] = m;
  if (whole === undefined && !frac) return null; // "", "$", "."
  const cents = Number((whole ?? "0").replaceAll(",", "")) * 100 + Number((frac ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}
