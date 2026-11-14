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

// ── Phase 1 Task 1: calendar dates ──

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * "Mar 4, 2027". A `date` column ("2027-03-04") is a calendar day and is shown
 * as is, in any zone. A timestamp is shown as its day in `tz` (required for one).
 */
export function formatDate(value: string, tz?: string): string {
  const m = DATE_ONLY.exec(value);
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
      throw new RangeError(`Invalid date: ${JSON.stringify(value)}`);
    }
    return formatter("UTC", { year: "numeric", month: "short", day: "numeric" }).format(d);
  }
  return formatter(tz as string, { year: "numeric", month: "short", day: "numeric" }).format(validDate(new Date(value), value));
}

/** "Nov 13, 2026 21:30": the day and 24-hour time of a timestamp in `tz`. */
export function formatDateTime(iso: string, tz: string): string {
  const { hour, minute } = parts(iso, tz);
  return `${formatDate(iso, tz)} ${hour}:${minute}`;
}

// ── Phase 2 Task 2: zoned local time ↔ UTC ──
// Appointment windows and actual times are typed in a place's zone (a
// `datetime-local` value, "YYYY-MM-DDTHH:mm") and stored as instants.

const LOCAL_MINUTE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const DAY_MS = 86_400_000;

/** "YYYY-MM-DDTHH:mm" of the instant `ms` in `tz` (seconds dropped). */
function localMinute(ms: number, tz: string): string {
  const p = partsOf(
    formatter(tz, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    validDate(new Date(ms), ms),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Offset of `tz` from UTC at the instant `ms`, in ms (local wall clock − UTC), to the minute. */
function offsetAt(ms: number, tz: string): number {
  const m = LOCAL_MINUTE.exec(localMinute(ms, tz))!;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return wall - Math.floor(ms / 60_000) * 60_000;
}

/** The inverse of zonedTimeToUtc, for form defaults: "2026-11-01T07:30:00Z" in Chicago → "2026-11-01T01:30". Seconds are dropped. */
export function utcToZonedLocal(iso: string, tz: string): string {
  return localMinute(validDate(new Date(iso), iso).getTime(), tz);
}

/**
 * "YYYY-MM-DDTHH:mm" read as a wall-clock time in `tz` → ISO UTC.
 * A time the clocks skip (spring forward, e.g. 02:30 on 2027-03-14 in Chicago)
 * or a malformed one ("2026-02-30T07:00") is null. A time that occurs twice
 * (fall back, 01:30 on 2026-11-01 in Chicago) is the earlier instant (CDT).
 * An invalid zone throws a RangeError, like the rest of this module.
 */
export function zonedTimeToUtc(local: string, tz: string): string | null {
  const m = typeof local === "string" ? LOCAL_MINUTE.exec(local) : null;
  if (!m) {
    formatter(tz, {}); // a bad zone is still an error, not a null
    return null;
  }
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const t = new Date(wall);
  if (h > 23 || mi > 59 || t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) {
    formatter(tz, {});
    return null;
  }
  // Every offset the zone has within a day of this wall time; a candidate is
  // right when it reads back as the same wall time.
  const offsets = new Set([offsetAt(wall - DAY_MS, tz), offsetAt(wall, tz), offsetAt(wall + DAY_MS, tz)]);
  const hits = [...offsets].map((o) => wall - o).filter((c) => localMinute(c, tz) === local);
  return hits.length ? new Date(Math.min(...hits)).toISOString() : null;
}
// ── end Phase 2 Task 2 ──
