// Provider units are converted here, at the driver boundary. Nothing past a
// driver sees metres or milliseconds: TMS works in miles and whole minutes.
// Inputs are `unknown` because they come straight out of a provider response.

export const METERS_PER_MILE = 1609.344;

/**
 * A fix or clock stamped further ahead of now than this is a clock fault and
 * is dropped, by the driver and by the sync's planning alike. The database
 * refuses more than 5 minutes; the minute between is margin for clock skew
 * between this server and the database (fix round 1).
 */
export const FUTURE_TOLERANCE_MS = 4 * 60_000;

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Metres → miles rounded to 0.1; negative, non-finite or non-numeric → null. */
export function metersToMiles(m: unknown): number | null {
  if (!finite(m) || m < 0) return null;
  return Math.round((m / METERS_PER_MILE) * 10) / 10;
}

/** Milliseconds → whole minutes (floor); a negative duration is 0; non-finite or non-numeric → null. */
export function msToMinutes(ms: unknown): number | null {
  if (!finite(ms)) return null;
  return ms < 0 ? 0 : Math.floor(ms / 60_000);
}

/** Degrees → whole degrees in 0..359; non-finite or non-numeric → null. */
export function normalizeHeading(deg: unknown): number | null {
  if (!finite(deg)) return null;
  return ((Math.round(deg) % 360) + 360) % 360;
}
