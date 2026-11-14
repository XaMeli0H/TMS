// Distances are miles (spec 5.5).

const MILES = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const RATE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1804.4 → "1,804" (whole miles). */
export function formatMiles(mi: number): string {
  return MILES.format(mi);
}

/** Revenue per mile: 650000 cents over 2402 mi → "$2.71/mi"; null without positive miles. */
export function formatRatePerMile(cents: number, miles: number): string | null {
  if (!Number.isFinite(miles) || miles <= 0) return null;
  return `${RATE.format(cents / 100 / miles)}/mi`;
}
