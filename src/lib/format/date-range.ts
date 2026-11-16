// Plausible dates (QA pass 2026-11-17, ACC-6): a typed day that is a real
// calendar day can still be a slip of the year ("1900-01-01" for a paper's
// expiry). One rule for every user-typed date, by what the date means:
//
//   expiry   a paper, an inspection, a registration runs out:   1990-01-01 … today + 30 years
//   planned  a day something is planned for:                     1990-01-01 … today + 30 years
//   birth    a person's date of birth:                           1900-01-01 … today − 14 years
//   happened a day something already happened (hired, reported,
//            completed, issued, an accident):                    1950-01-01 … today
//
// `today` is the room's day (todayIn of the room's zone), "YYYY-MM-DD". A
// form whose own rule is stricter keeps it and its sentence (a reported day
// after today stays "The reported date can't be after today."); this rule
// adds the bound the form did not have. The refusal is one code that carries
// its bounds, `date_out_of_range:<from>:<to>`, which errorMessage
// (src/lib/errors/messages.ts) words as "Check the year: use a date between
// <from> and <to>." Pure: forms, the seed and other modules (imports, money)
// may adopt it.

export type PlausibleDateKind = "expiry" | "planned" | "birth" | "happened";

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const CODE_PREFIX = "date_out_of_range:";

/** `day` ("YYYY-MM-DD") moved by whole years; Feb 29 becomes Feb 28 in a year without one. */
export function addYears(day: string, years: number): string {
  const m = ISO_DAY.exec(day);
  if (!m) throw new RangeError(`Invalid date: ${JSON.stringify(day)}`);
  const y = Number(m[1]) + years;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const d = m[2] === "02" && m[3] === "29" && !leap ? "28" : m[3];
  return `${String(y).padStart(4, "0")}-${m[2]}-${d}`;
}

/** The first and last day a date of `kind` may be, given the room's `today`. */
export function plausibleRange(kind: PlausibleDateKind, today: string): { from: string; to: string } {
  switch (kind) {
    case "expiry":
    case "planned":
      return { from: "1990-01-01", to: addYears(today, 30) };
    case "birth":
      return { from: "1900-01-01", to: addYears(today, -14) };
    case "happened":
      return { from: "1950-01-01", to: today };
  }
}

/** The refusal code of a day outside `from` … `to`. */
export function dateRangeCode(range: { from: string; to: string }): string {
  return `${CODE_PREFIX}${range.from}:${range.to}`;
}

/**
 * Null when `day` (a real calendar day "YYYY-MM-DD", checked by the caller)
 * is within the range of `kind`, else the refusal code (dateRangeCode). Days
 * compare as text: the format is fixed-width.
 */
export function plausibleDateError(day: string, kind: PlausibleDateKind, today: string): string | null {
  const range = plausibleRange(kind, today);
  return day < range.from || day > range.to ? dateRangeCode(range) : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Jan 1, 1990": a day as the product shows dates (formatDate), without a time zone. */
function shown(day: string): string {
  const m = ISO_DAY.exec(day)!;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${Number(m[1])}`;
}

/** The sentence of a dateRangeCode, or null for any other code (or a malformed one). */
export function dateRangeMessage(code: string): string | null {
  if (!code.startsWith(CODE_PREFIX)) return null;
  const [from, to] = code.slice(CODE_PREFIX.length).split(":");
  const ok = (d: string | undefined): d is string => d !== undefined && ISO_DAY.test(d) && Number(d.slice(5, 7)) >= 1 && Number(d.slice(5, 7)) <= 12;
  if (!ok(from) || !ok(to)) return null;
  return `Check the year: use a date between ${shown(from)} and ${shown(to)}.`;
}
