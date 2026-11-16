// Money is integer cents everywhere (spec 5.5). These are the only conversions
// between cents and what a person reads or types.

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const USD_WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** The minus sign (U+2212) every negative amount is shown with, never Intl's hyphen (QA MON-2). */
const MINUS = "\u2212";

/**
 * 650000 → "$6,500.00"; a negative amount with the minus sign: −12345 →
 * "−$123.45" (one rendering on every screen: payroll, the driver card,
 * reports). With `{ cents: "if_any" }` an amount is never rounded: whole
 * dollars without decimals ("$1,850"), anything else with its cents
 * ("$900.50") — for the loads list and its footer. With `{ cents: false }` →
 * "$6,500", rounded to the dollar with halves away from zero, so −$6,500.50 →
 * "−$6,501" like $6,500.50 → "$6,501" (headline figures only, never a list).
 * Display only: CSV files write plain numbers.
 */
export function formatCents(cents: number, opts: { cents?: boolean | "if_any" } = {}): string {
  if (cents < 0) {
    const shown = unsigned(-cents, opts);
    return /[1-9]/.test(shown) ? `${MINUS}${shown}` : shown;
  }
  return unsigned(cents === 0 ? 0 : cents, opts);
}

function unsigned(cents: number, opts: { cents?: boolean | "if_any" }): string {
  if (opts.cents === "if_any") return cents % 100 === 0 ? USD_WHOLE.format(cents / 100) : USD.format(cents / 100);
  if (opts.cents !== false) return USD.format(cents / 100);
  return USD_WHOLE.format(Math.round(cents / 100));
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
