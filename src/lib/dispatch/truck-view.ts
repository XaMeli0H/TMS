// How a truck reads on the live map's truck layers (Free trucks, All trucks):
// its state from the fix, a short place and a relative age. Pure: the fix's
// age comes from the model's clock, never from the system clock.

import { isUsState } from "@/lib/format/us";
import { STALE_POSITION_MIN } from "./eta";

/** Moving (a fresh fix at walking pace or faster), stopped (a fresh fix, slower or no speed), offline (no fix, or a stale one). */
export type TruckState = "moving" | "stopped" | "offline";

/** From this speed up a truck with a fresh fix is moving. */
export const MOVING_MPH = 3;

/**
 * `ageMin`: the fix's age in whole minutes (the model's ageMin), or null
 * without a usable fix. Exactly STALE_POSITION_MIN old is still fresh, as for
 * the estimates and the markers' `stale`.
 */
export function truckState(ageMin: number | null, speedMph: number | null): TruckState {
  if (ageMin === null || ageMin > STALE_POSITION_MIN) return "offline";
  return speedMph !== null && Number(speedMph) >= MOVING_MPH ? "moving" : "stopped";
}

// "…, Joliet, IL, 60431", "…, Joliet, IL 60431", "Joliet, IL", optionally followed by ", USA".
const CITY_STATE = /(?:^|,)\s*([^,]+?)\s*,\s*([A-Z]{2})(?:\s*,?\s*\d{5}(?:-\d{4})?)?(?:\s*,\s*(?:USA|US))?\s*$/;

/** "1200 W Main St, Joliet, IL, 60431" → "Joliet, IL"; a label without a recognisable city and state is kept as is. */
export function shortPlace(label: string | null): string | null {
  if (label === null) return null;
  const text = label.trim();
  if (text === "") return null;
  const m = CITY_STATE.exec(text);
  return m && isUsState(m[2]) ? `${m[1]}, ${m[2]}` : text;
}

const DAY_MIN = 24 * 60;

/**
 * "now" (under a minute), "5 min ago", "3 h ago", "2 d ago" up to seven days;
 * older: the fix's day in `tz` ("Nov 3", with the year when it is not this year's).
 */
export function relativeAge(ageMin: number, locatedAt: string, now: Date, tz: string): string {
  if (ageMin < 1) return "now";
  if (ageMin < 60) return `${ageMin} min ago`;
  if (ageMin < DAY_MIN) return `${Math.floor(ageMin / 60)} h ago`;
  if (ageMin <= 7 * DAY_MIN) return `${Math.floor(ageMin / DAY_MIN)} d ago`;
  const year = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric" }).format(d);
  const at = new Date(locatedAt);
  const sameYear = year(at) === year(now);
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(at);
}
