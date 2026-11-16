// The payroll week (Phase 10): Tuesday 00:00 to Monday 23:59:59 in the
// room's time zone; a load belongs to the week of its Delivered step; the
// week is paid on the Friday after its Monday. A week is named by its
// Tuesday ("YYYY-MM-DD"). The database states the same rule
// (payroll_week_start and settlement_fill in migration 0015);
// scripts/qa-payroll-parity.ts compares them. Pure.
import { addDays, addYears, dayIn, isCalendarDate } from "@/lib/accounting/dates";
import { zonedTimeToUtc } from "@/lib/format/datetime";

const DAY_MS = 86_400_000;

/** Day of week of a calendar date, 0 = Sunday … 6 = Saturday (calendar arithmetic in UTC, not "today"). */
function weekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** The Tuesday on or before `day`. */
export function weekStartOf(day: string): string {
  return addDays(day, -((weekday(day) + 5) % 7));
}

/** Whether `v` is a calendar date that is a Tuesday. */
export function isWeekStart(v: unknown): v is string {
  return isCalendarDate(v) && weekday(v) === 2;
}

/** The Monday a week ends on. */
export const weekEndOf = (start: string): string => addDays(start, 6);
/** The Friday a week is paid on. */
export const payDayOf = (start: string): string => addDays(start, 10);

/** How many days after the end of its week a one-off amount may be dated. */
export const ITEM_DAYS_AFTER_WEEK = 31;

/**
 * The days a one-off amount may be dated (QA MON-3), both ends included. A
 * waiting amount is taken by the driver's first settlement paid on or after
 * its date (pay day = the week's Tuesday + 10), so its date picks the week:
 * from a year before today, so a late entry still lands in the next
 * settlement, up to 31 days after the end of the current week, so an amount
 * can be put about a month ahead and no further. An amount added on a draft
 * belongs to that settlement whatever its date; the window is the
 * settlement's own week: from a year before its end to 31 days after it.
 * The database guard (migration 0024, guard_driver_pay_item_values) states
 * the same window; scripts/qa-payroll-parity.ts compares them.
 */
export function itemDateWindow(anchor: { today: string } | { weekStart: string }): { from: string; to: string } {
  if ("weekStart" in anchor) {
    const end = weekEndOf(anchor.weekStart);
    return { from: addYears(end, -1), to: addDays(end, ITEM_DAYS_AFTER_WEEK) };
  }
  return { from: addYears(anchor.today, -1), to: addDays(weekEndOf(weekStartOf(anchor.today)), ITEM_DAYS_AFTER_WEEK) };
}

/** The week of an instant (a Delivered step) in zone `tz`. */
export function weekOfInstant(iso: string, tz: string): string {
  return weekStartOf(dayIn(iso, tz));
}

/** The week's instants: from its Tuesday 00:00 (inclusive) to the next Tuesday 00:00 (exclusive) in `tz`. A DST week is 167 or 169 hours long. */
export function weekBounds(start: string, tz: string): { from: string; to: string } {
  const from = zonedTimeToUtc(`${start}T00:00`, tz);
  const to = zonedTimeToUtc(`${addDays(start, 7)}T00:00`, tz);
  if (from === null || to === null) throw new RangeError(`No midnight on ${start} in ${tz}`);
  return { from, to };
}

/** Whether instant `iso` falls in the week starting `start` in `tz`. */
export function inWeek(iso: string, start: string, tz: string): boolean {
  const { from, to } = weekBounds(start, tz);
  const t = Date.parse(iso);
  return t >= Date.parse(from) && t < Date.parse(to);
}

/** The ISO 8601 week number of a calendar date (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeekNumber(day: string): number {
  const t = Date.parse(`${day}T00:00:00Z`);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday 0
  const thursday = t + (3 - dow) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4);
  const jan4dow = (new Date(jan4).getUTCDay() + 6) % 7;
  const firstThursday = jan4 + (3 - jan4dow) * DAY_MS;
  return 1 + Math.round((thursday - firstThursday) / (7 * DAY_MS));
}

/** The week's number on the screen: the ISO week number of its Monday (the week's last day). */
export const weekNumberOf = (start: string): number => isoWeekNumber(weekEndOf(start));

/** "11/10/2026". */
export function usDate(day: string): string {
  const [y, m, d] = day.split("-");
  return `${m}/${d}/${y}`;
}

/** "Week #47 · 11/10/2026 – 11/16/2026 · Due 11/20/2026". */
export function weekLabel(start: string): string {
  return `Week #${weekNumberOf(start)} · ${usDate(start)} – ${usDate(weekEndOf(start))} · Due ${usDate(payDayOf(start))}`;
}

/** The week the screen opens on: the last week that has ended (the week before today's). */
export function defaultWeek(today: string): string {
  return addDays(weekStartOf(today), -7);
}

/** `count` weeks ending at `newest`, newest first. */
export function weekStrip(newest: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(newest, -7 * i));
}
