// The Planner board's week (Phase 9): Monday to Sunday in the room's zone, as
// the Reports screen counts weeks (src/lib/reports/period.ts weekStart). The
// week is in the URL as its Monday (`?week=YYYY-MM-DD`); anything else is the
// week of today (todayIn of the room, from the caller). Pure.
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { isIsoDate } from "@/lib/grid/url-state";
import { addDays, rangeLabel, weekStart } from "@/lib/reports/period";

export const WEEK_DAYS = 7;

export interface PlannerWeek {
  /** The Monday, "YYYY-MM-DD". */
  monday: string;
  /** Monday … Sunday. */
  days: string[];
  /** The Mondays of the weeks before and after, and of today's week. */
  prev: string;
  next: string;
  current: string;
  isCurrent: boolean;
  /** Today's column (0 Monday … 6 Sunday), or null when today is not in this week. */
  todayIndex: number | null;
  /**
   * Eight instants (ms): the local midnight starting each day, then the next
   * Monday's. A day is [boundaries[i], boundaries[i + 1]): 23 or 25 hours on
   * the nights the clocks change.
   */
  boundaries: number[];
  /** "Nov 16 – Nov 22, 2026". */
  label: string;
}

/** The Monday `?week=` names when it is a real calendar day that is a Monday, else the Monday of `today`'s week. */
export function weekParam(value: string | undefined, today: string): string {
  if (typeof value === "string" && isIsoDate(value) && weekStart(value) === value) return value;
  return weekStart(today);
}

/** The local midnight starting `day` in `tz`, as ms (US midnights always exist: the clocks change at 02:00). */
function midnight(day: string, tz: string): number {
  const iso = zonedTimeToUtc(`${day}T00:00`, tz);
  if (iso === null) throw new RangeError(`no midnight on ${day} in ${tz}`);
  return Date.parse(iso);
}

/** The week `?week=` asks for (weekParam), seen from `today` in `tz`. */
export function plannerWeek(value: string | undefined, today: string, tz: string): PlannerWeek {
  const monday = weekParam(value, today);
  const current = weekStart(today);
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => addDays(monday, i));
  const at = days.indexOf(today);
  return {
    monday,
    days,
    prev: addDays(monday, -WEEK_DAYS),
    next: addDays(monday, WEEK_DAYS),
    current,
    isCurrent: monday === current,
    todayIndex: at < 0 ? null : at,
    boundaries: [...days, addDays(monday, WEEK_DAYS)].map((d) => midnight(d, tz)),
    label: rangeLabel({ from: monday, to: days[WEEK_DAYS - 1] }),
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A column header: "Mon" and "11/16" (calendar arithmetic on the date itself, no zone involved). */
export function dayHeading(day: string): { weekday: string; date: string } {
  const [y, m, d] = day.split("-").map(Number);
  return { weekday: WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()], date: `${m}/${d}` };
}
