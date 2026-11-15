// Periods of the Reports screen (Phase 6): the presets, a custom range, the
// period each is compared with, and the buckets of the trend chart. Every date
// is a calendar day "YYYY-MM-DD" of the room's zone; "today" comes from the
// caller (todayIn of the room). Weeks start on Monday. Pure.
import { formatDate } from "@/lib/format/datetime";
import { isIsoDate } from "@/lib/grid/url-state";

export const PERIOD_PRESETS = [
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "last_90", label: "Last 90 days" },
] as const;

export type PeriodPreset = (typeof PERIOD_PRESETS)[number]["key"];
export type PeriodKey = PeriodPreset | "custom";

export const DEFAULT_PERIOD: PeriodPreset = "this_month";
/** The longest range the database answers (report_period). */
export const MAX_PERIOD_DAYS = 400;
/** A period shorter than this many days is charted by day, a longer one by week. */
export const DAILY_BELOW_DAYS = 15;

export type DateRange = { from: string; to: string };

export type Period = DateRange & {
  key: PeriodKey;
  /** The period the change of each indicator is measured against. */
  previous: DateRange;
};

export function isPeriodPreset(v: unknown): v is PeriodPreset {
  return typeof v === "string" && PERIOD_PRESETS.some((p) => p.key === v);
}

const pad = (n: number) => String(n).padStart(2, "0");
function toUtc(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function fromUtc(t: Date): string {
  return `${String(t.getUTCFullYear()).padStart(4, "0")}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** `date` moved by `n` calendar days. */
export function addDays(date: string, n: number): string {
  const t = toUtc(date);
  t.setUTCDate(t.getUTCDate() + n);
  return fromUtc(t);
}

/** Days from `from` to `to`, both counted: the same day is 1. */
export function dayCount(r: DateRange): number {
  return Math.round((toUtc(r.to).getTime() - toUtc(r.from).getTime()) / 86_400_000) + 1;
}

/** The Monday of the week `date` falls in. */
export function weekStart(date: string): string {
  const dow = toUtc(date).getUTCDay(); // 0 Sunday … 6 Saturday
  return addDays(date, -((dow + 6) % 7));
}

function monthStart(date: string): string {
  return `${date.slice(0, 8)}01`;
}
function monthEnd(date: string): string {
  const t = toUtc(monthStart(date));
  t.setUTCMonth(t.getUTCMonth() + 1);
  t.setUTCDate(0);
  return fromUtc(t);
}
/** The first day of the month before `date`'s. */
function previousMonthStart(date: string): string {
  return monthStart(addDays(monthStart(date), -1));
}

/** The range just before `r` with as many days. */
export function precedingRange(r: DateRange): DateRange {
  const n = dayCount(r);
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
}

/**
 * A preset's range on `today` and its comparison:
 * - This week: Monday to today, against the same weekdays of last week;
 * - Last week: Monday to Sunday, against the week before;
 * - This month: the 1st to today, against the same days of last month (cut at
 *   its end: on Mar 31 the comparison is Feb 1 – Feb 28);
 * - Last month: the whole month, against the whole month before;
 * - Last 90 days: today and the 89 days before, against the 90 days before.
 */
export function presetPeriod(key: PeriodPreset, today: string): Period {
  switch (key) {
    case "this_week": {
      const from = weekStart(today);
      return { key, from, to: today, previous: { from: addDays(from, -7), to: addDays(today, -7) } };
    }
    case "last_week": {
      const from = addDays(weekStart(today), -7);
      return { key, from, to: addDays(from, 6), previous: { from: addDays(from, -7), to: addDays(from, -1) } };
    }
    case "this_month": {
      const from = monthStart(today);
      const prevFrom = previousMonthStart(today);
      const sameDay = `${prevFrom.slice(0, 8)}${today.slice(8)}`;
      const prevEnd = monthEnd(prevFrom);
      return { key, from, to: today, previous: { from: prevFrom, to: isIsoDate(sameDay) && sameDay < prevEnd ? sameDay : prevEnd } };
    }
    case "last_month": {
      const from = previousMonthStart(today);
      const prev = previousMonthStart(from);
      return { key, from, to: monthEnd(from), previous: { from: prev, to: monthEnd(prev) } };
    }
    case "last_90": {
      const r = { from: addDays(today, -89), to: today };
      return { key, ...r, previous: precedingRange(r) };
    }
  }
}

/**
 * A custom range: the dates the right way round, at most MAX_PERIOD_DAYS long
 * (a longer one keeps its end and is cut at the start; `clipped` says so),
 * compared with the range just before it.
 */
export function customPeriod(a: string, b: string): Period & { clipped: boolean } {
  let from = a <= b ? a : b;
  const to = a <= b ? b : a;
  const clipped = dayCount({ from, to }) > MAX_PERIOD_DAYS;
  if (clipped) from = addDays(to, -(MAX_PERIOD_DAYS - 1));
  return { key: "custom", from, to, previous: precedingRange({ from, to }), clipped };
}

/** "Nov 1 – Nov 15, 2026"; one year written once; "Nov 15, 2026" for one day. */
export function rangeLabel(r: DateRange): string {
  if (r.from === r.to) return formatDate(r.from);
  const sameYear = r.from.slice(0, 4) === r.to.slice(0, 4);
  const start = sameYear ? formatDate(r.from).replace(/, \d{4}$/, "") : formatDate(r.from);
  return `${start} – ${formatDate(r.to)}`;
}

export type Bucket = "day" | "week";

/** By day for a period shorter than DAILY_BELOW_DAYS days, else by week. */
export function bucketFor(r: DateRange): Bucket {
  return dayCount(r) < DAILY_BELOW_DAYS ? "day" : "week";
}

export type TrendPoint = { start: string; loads: number; revenueCents: number };

/**
 * Every bucket of `r` in order, the database's rows (report_trend: buckets
 * with loads, by their first day) filled in and the rest zero. A week bucket
 * starts on the Monday of its week, so the first one may start before `r`.
 */
export function trendBuckets(r: DateRange, bucket: Bucket, rows: readonly { bucket_start: string; loads: number; revenue_cents: number }[]): TrendPoint[] {
  const by = new Map(rows.map((x) => [x.bucket_start, x]));
  const out: TrendPoint[] = [];
  const step = bucket === "day" ? 1 : 7;
  for (let d = bucket === "day" ? r.from : weekStart(r.from); d <= r.to; d = addDays(d, step)) {
    const x = by.get(d);
    out.push({ start: d, loads: x?.loads ?? 0, revenueCents: x?.revenue_cents ?? 0 });
  }
  return out;
}

/** A bucket's label on the chart and in its table: "Nov 9". */
export function bucketLabel(start: string): string {
  return formatDate(start).replace(/, \d{4}$/, "");
}
