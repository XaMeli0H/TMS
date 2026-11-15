// Expiry dates of permits and inspections (inspection, registration, CDL,
// medical card): expired is bad, within EXPIRY_WARN_DAYS is a warning.
// Dates are calendar days ("YYYY-MM-DD"); `today` is todayIn(room tz). Pure.

export const EXPIRY_WARN_DAYS = 30;

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** Calendar days from `today` to `date`; negative once passed. */
export function daysUntil(date: string, today: string): number {
  return dayNumber(date) - dayNumber(today);
}

/** "bad" when expired, "warn" from today to EXPIRY_WARN_DAYS ahead, otherwise (or without a date) null. */
export function expiryTone(date: string | null, today: string): "bad" | "warn" | null {
  if (!date) return null;
  const days = daysUntil(date, today);
  if (days < 0) return "bad";
  return days <= EXPIRY_WARN_DAYS ? "warn" : null;
}
