// Dates and times in a given IANA zone. The database stores timestamptz; the
// room's zone (organizations.timezone) or a place's zone decides what a person
// sees. "Today" on the server is todayIn(tz), never the UTC date.

/** Zones a room may use; organizations.timezone has the same check in SQL. */
export const US_TIMEZONES: { value: string; label: string }[] = [
  { value: "America/New_York", label: "Eastern" },
  { value: "America/Chicago", label: "Central" },
  { value: "America/Denver", label: "Mountain" },
  { value: "America/Phoenix", label: "Arizona" },
  { value: "America/Los_Angeles", label: "Pacific" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
];

/** Formatter for `tz`; a RangeError naming the zone if it is not a valid IANA zone. */
function formatter(tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  // An empty or missing zone would silently mean the server's own zone.
  if (typeof tz !== "string" || tz === "") throw new RangeError(`Invalid time zone: ${JSON.stringify(tz)}`);
  try {
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: tz });
  } catch {
    throw new RangeError(`Invalid time zone: ${JSON.stringify(tz)}`);
  }
}

/** A Date that holds a real instant; a RangeError naming the input otherwise. */
function validDate(d: Date, input: unknown): Date {
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid date: ${JSON.stringify(String(input))}`);
  return d;
}

function partsOf(f: Intl.DateTimeFormat, d: Date): Partial<Record<Intl.DateTimeFormatPartTypes, string>> {
  return Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
}

/** "YYYY-MM-DD" of `now` in `tz`. Built from parts, not from a locale's date format. */
export function todayIn(tz: string, now: Date = new Date()): string {
  const p = partsOf(formatter(tz, { year: "numeric", month: "2-digit", day: "2-digit" }), validDate(now, now));
  return `${p.year}-${p.month}-${p.day}`;
}

function parts(iso: string, tz: string): { weekday: string; hour: string; minute: string } {
  const p = partsOf(formatter(tz, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), validDate(new Date(iso), iso));
  return { weekday: p.weekday ?? "", hour: p.hour ?? "", minute: p.minute ?? "" };
}

/** "Mon 07:00": weekday and 24-hour time in `tz`. */
export function formatDayTime(iso: string, tz: string): string {
  const { weekday, hour, minute } = parts(iso, tz);
  return `${weekday} ${hour}:${minute}`;
}

/** "Mon 07:00–14:00" within one local day; "Mon 22:00 – Tue 02:00" across days; just the start without an end. */
export function formatWindow(startIso: string, endIso: string | null, tz: string): string {
  const start = formatDayTime(startIso, tz);
  if (endIso === null) return start;
  if (todayIn(tz, new Date(startIso)) === todayIn(tz, new Date(endIso))) {
    const { hour, minute } = parts(endIso, tz);
    return `${start}–${hour}:${minute}`;
  }
  return `${start} – ${formatDayTime(endIso, tz)}`;
}

/**
 * 65 → "1h 05m"; signed: "+1h 05m", "−0h 20m" (U+2212 minus). Negative values
 * always carry the minus. A non-finite value (NaN, Infinity) gives "—".
 */
export function formatDuration(minutes: number, opts: { signed?: boolean } = {}): string {
  if (!Number.isFinite(minutes)) return "—";
  const total = Math.round(minutes);
  const abs = Math.abs(total);
  const body = `${Math.floor(abs / 60)}h ${String(abs % 60).padStart(2, "0")}m`;
  if (total < 0) return `−${body}`;
  return opts.signed ? `+${body}` : body;
}
