// The Stats tab of Reports (Phase 6b, docs/superpowers/specs/
// 2026-11-16-phase-6b-stats-charts-design.md): its URL state and its days.
// A Stats week runs Sunday to Saturday (Overview keeps Monday); every date is
// a calendar day "YYYY-MM-DD" of the room's zone and "today" comes from the
// caller (todayIn of the room). Pure.
import { isIsoDate } from "@/lib/grid/url-state";
import { addDays, dayCount, type DateRange } from "./period";

export const STATS_PATH = "/reports/stats";

/** The week ranges offered for the weekly charts, in weeks; the default is 12. */
export const WEEK_PRESETS = [4, 12, 26, 52] as const;
export type WeekPreset = (typeof WEEK_PRESETS)[number];
export const DEFAULT_WEEKS: WeekPreset = 12;
/** The longest weekly range the database answers (stats_period: 371 days). */
export const MAX_WEEKS = 53;
/** How many months the ownership charts show, the current one last. */
export const OWNERSHIP_MONTHS = 12;

const pad = (n: number) => String(n).padStart(2, "0");

/** The Sunday of the week `date` falls in. */
export function sundayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return addDays(date, -new Date(Date.UTC(y, m - 1, d)).getUTCDay());
}

/** Sunday to Saturday of the week `date` falls in. */
export function weekOf(date: string): DateRange {
  const from = sundayOf(date);
  return { from, to: addDays(from, 6) };
}

/** This week and last week on `today`, each Sunday to Saturday. */
export function weekPair(today: string): { thisWeek: DateRange; lastWeek: DateRange } {
  const thisWeek = weekOf(today);
  return { thisWeek, lastWeek: weekOf(addDays(thisWeek.from, -7)) };
}

/** The seven days of a week, Sunday first. */
export function daysOf(week: DateRange): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(week.from, i));
}

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export type StatsState = {
  /** A preset number of weeks, or "custom" when `from` and `to` are given. */
  weeks: WeekPreset | "custom";
  /** A custom range as given (either order); null for a preset. */
  range: DateRange | null;
  /** The day of Trucks by hour as given; null for today. */
  day: string | null;
};

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The state of a request's query: `weeks` (4, 12, 26 or 52; anything else is
 * 12), or a custom `from`–`to` (two real dates; one alone is ignored), and
 * `day` for Trucks by hour (a real date, else today).
 */
export function parseStatsState(sp: Params): StatsState {
  const from = first(sp.from)?.trim() ?? "";
  const to = first(sp.to)?.trim() ?? "";
  const custom = isIsoDate(from) && isIsoDate(to);
  const w = Number(first(sp.weeks));
  const day = first(sp.day)?.trim() ?? "";
  return {
    weeks: custom ? "custom" : (WEEK_PRESETS as readonly number[]).includes(w) ? (w as WeekPreset) : DEFAULT_WEEKS,
    range: custom ? { from, to } : null,
    day: isIsoDate(day) ? day : null,
  };
}

export type WeekRange = DateRange & {
  /** The Sunday of every week of the range, in order. */
  weeks: string[];
  /** True when a custom range was longer than MAX_WEEKS and was cut at its start. */
  clipped: boolean;
};

/**
 * The weekly charts' range on `today`: whole weeks, Sunday to Saturday. A
 * preset of n weeks ends with this week; a custom range covers the weeks of
 * its two dates (the right way round), at most MAX_WEEKS (a longer one keeps
 * its end).
 */
export function resolveWeeks(s: StatsState, today: string): WeekRange {
  let from: string;
  let to: string;
  let clipped = false;
  if (s.weeks === "custom" && s.range) {
    const a = s.range.from <= s.range.to ? s.range.from : s.range.to;
    const b = s.range.from <= s.range.to ? s.range.to : s.range.from;
    from = sundayOf(a);
    to = weekOf(b).to;
    if (dayCount({ from, to }) > MAX_WEEKS * 7) {
      from = addDays(to, -(MAX_WEEKS * 7 - 1));
      clipped = true;
    }
  } else {
    const n = s.weeks === "custom" ? DEFAULT_WEEKS : s.weeks;
    to = weekOf(today).to;
    from = addDays(sundayOf(today), -7 * (n - 1));
  }
  const weeks: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 7)) weeks.push(d);
  return { from, to, weeks, clipped };
}

/** The day of Trucks by hour: the state's day when it is not after today, else today. */
export function resolveDay(s: StatsState, today: string): string {
  return s.day !== null && s.day <= today ? s.day : today;
}

/** The first day of each of the OWNERSHIP_MONTHS months ending with `today`'s, and the range from the first to today. */
export function ownershipMonths(today: string): DateRange & { months: string[] } {
  const [y, m] = today.split("-").map(Number);
  const months = Array.from({ length: OWNERSHIP_MONTHS }, (_, i) => {
    const k = y * 12 + (m - 1) - (OWNERSHIP_MONTHS - 1 - i);
    return `${String(Math.floor(k / 12)).padStart(4, "0")}-${pad((k % 12) + 1)}-01`;
  });
  return { from: months[0], to: today, months };
}

function query(s: StatsState): string {
  const u = new URLSearchParams();
  if (s.weeks === "custom" && s.range) {
    u.set("from", s.range.from);
    u.set("to", s.range.to);
  } else if (s.weeks !== DEFAULT_WEEKS) u.set("weeks", String(s.weeks));
  if (s.day !== null) u.set("day", s.day);
  const text = u.toString();
  return text === "" ? "" : `?${text}`;
}

/** A link to the Stats tab with `patch` applied. A preset drops a custom range. */
export function statsHref(s: StatsState, patch: Partial<StatsState> = {}): string {
  const next = { ...s, ...patch };
  if (next.weeks !== "custom") next.range = null;
  return `${STATS_PATH}${query(next)}`;
}

/**
 * The CSV of chart `chart`: a weekly one over the resolved range `r` (so the
 * file matches the page); a monthly or fleet one needs no range (the last
 * OWNERSHIP_MONTHS months); Trucks by hour takes its `day`.
 */
export function statsExportHref(chart: string, r?: DateRange | null, day?: string): string {
  const u = new URLSearchParams({ chart });
  if (r) {
    u.set("from", r.from);
    u.set("to", r.to);
  }
  if (day) u.set("day", day);
  return `${STATS_PATH}/export?${u.toString()}`;
}

/** The loads list's All tab of the loads entered (created) on the days of `r`. */
export function enteredHref(r: DateRange): string {
  return `/loads?tab=all&f.entered=${r.from}..${r.to}`;
}
