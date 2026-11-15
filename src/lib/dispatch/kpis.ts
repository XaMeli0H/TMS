// Ranges for the live map's KPIs ("Linehaul this week").

const DAY_MS = 86_400_000;

/** Offset of `tz` from UTC at instant `t`, in milliseconds (local − UTC). */
function offsetMs(t: number, tz: string): number {
  if (typeof tz !== "string" || tz === "") throw new RangeError(`Invalid time zone: ${JSON.stringify(tz)}`);
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    throw new RangeError(`Invalid time zone: ${JSON.stringify(tz)}`);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  const local = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return local - Math.floor(t / 1000) * 1000;
}

/** UTC instant of local midnight starting the calendar day `dayUtc` (a UTC-midnight stand-in for the local date) in `tz`. */
function localMidnight(dayUtc: number, tz: string): number {
  // Two passes: the offset at the guess, then at the corrected instant
  // (differs only when a transition lies between them). US transitions are
  // at 02:00, so midnight always exists and is never ambiguous.
  const first = dayUtc - offsetMs(dayUtc, tz);
  return dayUtc - offsetMs(first, tz);
}

/** Monday 00:00 to the next Monday 00:00 in `tz`, as UTC ISO; `today` is "YYYY-MM-DD" (from `todayIn(tz)`). */
export function weekRange(today: string, tz: string): { gte: string; lt: string } {
  const m = typeof today === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(today) : null;
  if (!m) throw new RangeError(`Invalid day: ${JSON.stringify(today)}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = Date.UTC(y, mo - 1, d);
  const check = new Date(day);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new RangeError(`Invalid day: ${JSON.stringify(today)}`);

  const sinceMonday = (check.getUTCDay() + 6) % 7; // calendar arithmetic on the date itself, no zone involved
  const monday = day - sinceMonday * DAY_MS;
  return { gte: new Date(localMidnight(monday, tz)).toISOString(), lt: new Date(localMidnight(monday + 7 * DAY_MS, tz)).toISOString() };
}
