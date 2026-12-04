// Rules of the company files list. Pure.

export const COMPANY_FILES_PAGE_SIZE = 50;
/** An expiry date this near (in days) is marked. */
export const EXPIRES_SOON_DAYS = 30;

export type ExpiryState = "expired" | "soon" | "ok";

/** Both days YYYY-MM-DD; `today` is todayIn(tz). The expiry day itself is still "soon". */
export function expiryState(date: string | null, today: string): ExpiryState | null {
  if (date === null) return null;
  if (date < today) return "expired";
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= EXPIRES_SOON_DAYS ? "soon" : "ok";
}
