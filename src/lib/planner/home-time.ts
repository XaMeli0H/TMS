// Home time on the Planner (colleague point 6, decisions 453 and 466): a
// driver's "home from .. to .." period. Days are calendar days in the room's
// zone, both ends included, the same rule as migration 0051's
// loads_home_time_check, so the board offers nothing the server refuses. Pure.
import { todayIn } from "@/lib/format/datetime";
import type { Refusal } from "@/lib/loads/assign-rules";
import { tripSpan } from "./span";

/** Calendar days "YYYY-MM-DD", from ≤ to, both included. */
export interface DayRange {
  from: string;
  to: string;
}

export type HomePeriod = { starts_on: string; ends_on: string };

/** The longest period in calendar days, both ends included (0051: ends_on - starts_on <= 89). */
export const HOME_TIME_MAX_DAYS = 90;
export const HOME_TIME_NOTE_MAX = 200;

/** The load's first and last trip day in `tz`, or null when it has no dates. */
export function tripDays(r: { trip_start: string | null; trip_end: string | null }, tz: string): DayRange | null {
  const span = tripSpan(r);
  if (!span) return null;
  return { from: todayIn(tz, new Date(span.start)), to: todayIn(tz, new Date(span.end)) };
}

/** Whether two day ranges share a day; both ends count. */
export function overlaps(a: DayRange, b: DayRange): boolean {
  return a.from <= b.to && b.from <= a.to;
}

/** The first period that meets `days`, by start day; null when none does or there are no days. */
export function homeTimeOn<P extends HomePeriod>(periods: readonly P[], days: DayRange | null): P | null {
  if (!days) return null;
  const hit = periods.filter((p) => overlaps({ from: p.starts_on, to: p.ends_on }, days));
  hit.sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  return hit[0] ?? null;
}

/** "On home time" when one of the driver's periods meets the trip days; null otherwise. */
export function homeTimeRefusal(periods: readonly HomePeriod[], days: DayRange | null): Refusal | null {
  return homeTimeOn(periods, days) ? { code: "driver_home_time", reason: "on home time" } : null;
}

const md = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;

/** "12/10–12/14"; one day reads "12/10". */
export function homeTimeText(p: HomePeriod): string {
  return p.starts_on === p.ends_on ? md(p.starts_on) : `${md(p.starts_on)}–${md(p.ends_on)}`;
}

/** Days from `from` to `to` ("YYYY-MM-DD"), 0 for the same day. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: string) => ISO_DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export type HomeTimeForm = { id: string | null; driverId: string; startsOn: string; endsOn: string; note: string | null };

/**
 * The posted home time form (fields id, driver_id, starts_on, ends_on, note;
 * dates in ISO as the date field posts them). Field errors are message codes:
 * required, invalid, home_time_order, home_time_too_long, too_long.
 */
export function parseHomeTimeForm(input: FormData): { ok: true; value: HomeTimeForm } | { ok: false; fieldErrors: Record<string, string> } {
  const text = (k: string) => {
    const v = input.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
  const fieldErrors: Record<string, string> = {};
  const id = text("id");
  const driverId = text("driver_id");
  const startsOn = text("starts_on");
  const endsOn = text("ends_on");
  const note = text("note");
  if (driverId === "") fieldErrors.driver_id = "required";
  if (startsOn === "") fieldErrors.starts_on = "required";
  else if (!isDay(startsOn)) fieldErrors.starts_on = "invalid";
  if (endsOn === "") fieldErrors.ends_on = "required";
  else if (!isDay(endsOn)) fieldErrors.ends_on = "invalid";
  if (!fieldErrors.starts_on && !fieldErrors.ends_on) {
    if (endsOn < startsOn) fieldErrors.ends_on = "home_time_order";
    else if (daysBetween(startsOn, endsOn) + 1 > HOME_TIME_MAX_DAYS) fieldErrors.ends_on = "home_time_too_long";
  }
  if (note.length > HOME_TIME_NOTE_MAX) fieldErrors.note = "too_long";
  if (Object.keys(fieldErrors).length) return { ok: false, fieldErrors };
  return { ok: true, value: { id: id === "" ? null : id, driverId, startsOn, endsOn, note: note === "" ? null : note } };
}
