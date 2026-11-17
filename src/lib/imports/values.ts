// Reading the cells of an imported file (Phase 12): one value of a
// spreadsheet or CSV cell becomes the string the section's form parser reads
// (the same validators and codes as the forms), or an error code. Pure: the
// preview and the apply run the same code on the server, and the tests run it
// here. Formulas are never evaluated: the reader keeps the result the
// spreadsheet saved.
import { US_STATES } from "@/lib/format/us";

/**
 * One cell as the readers give it: text (CSV, text cells), a number, a
 * boolean, a date (exceljs gives a date-formatted cell as a Date at UTC
 * midnight), empty, a spreadsheet error such as #N/A, or a formula whose
 * result the file did not save (`formula`: its text, never evaluated).
 */
export type RawCell = string | number | boolean | Date | null | { error: string } | { formula: string };

/** What the import of a field is: decides how a cell becomes the form's string. */
export type ValueKind = "code" | "text" | "vin" | "int" | "decimal" | "miles" | "date" | "enum" | "state" | "phone" | "email" | "zip" | "bool" | "tags" | "docket" | "terms";

export type Coerced = { value: string } | { error: string };

export type Option = { value: string; label: string };

/** A number as plain digits ("1031", "12.5"), never "1e+21"-style when it can be helped. */
export function numberText(n: number): string {
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return BigInt(n).toString();
  return String(Math.round(n * 1e9) / 1e9);
}

/** True when a cell holds nothing: null, or text that is only spaces. */
export function isBlank(c: RawCell): boolean {
  return c === null || (typeof c === "string" && c.trim() === "");
}

/** Text of a cell for messages and for editing in place ("" for empty; dates as MM/DD/YYYY). */
export function cellText(c: RawCell): string {
  if (c === null) return "";
  if (typeof c === "string") return c;
  if (typeof c === "number") return numberText(c);
  if (typeof c === "boolean") return c ? "Yes" : "No";
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? "" : `${pad(c.getUTCMonth() + 1)}/${pad(c.getUTCDate())}/${c.getUTCFullYear()}`;
  if ("formula" in c) return `=${c.formula}`;
  return c.error;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

// ── Numbers, money, miles ──

/** A grouped or plain number ("1,234.5", "-12", "$1,000"): the number, or null. A comma only between groups of three. */
export function parseNumber(raw: string): number | null {
  const s = raw.trim().replace(/^\$/, "").replace(/^\((.*)\)$/, "-$1").trim();
  if (!/^-?\$?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?$/.test(s) || !/\d/.test(s)) return null;
  const n = Number(s.replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Dollars as whole cents ("$1,234.56" → 123456; 12.345 rounds to 1235); null for anything else. */
export function toCents(c: RawCell): number | null {
  const n = typeof c === "number" ? c : typeof c === "string" ? parseNumber(c) : null;
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** Miles to the tenth ("123,456.75 mi" → 123456.8); null for anything else. */
export function toMiles(c: RawCell): number | null {
  const n = typeof c === "number" ? c : typeof c === "string" ? parseNumber(c.trim().replace(/\s*(mi|miles)\.?$/i, "")) : null;
  if (n === null || !Number.isFinite(n)) return null;
  return Math.round(n * 10) / 10;
}

// ── Dates ──

/** Days between the spreadsheet epoch (1899-12-30, which absorbs Excel's 1900 leap-year bug for every date after February 1900) and a date. */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** A spreadsheet serial day number (45000 is 2023-03-15) as an ISO date; null for a fraction-only time or past year 9999. */
export function serialToIso(n: number): string | null {
  if (!Number.isFinite(n) || n < 61 || n > 2_958_465) return null;
  const t = new Date(EXCEL_EPOCH_MS + Math.floor(n) * DAY_MS);
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** A time after the date ("2027-03-15T00:00:00Z", "3/15/2027 10:30 PM") is ignored. */
const stripTime = (s: string) => s.trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*([ap]m|z|[+-]\d{2}:?\d{2})?$/i, "");

/** Text written with a two-digit year ("01/15/31"): refused, never given a century (FL-1). */
export function hasTwoDigitYear(c: RawCell): boolean {
  return typeof c === "string" && /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2}$/.test(stripTime(c));
}

/**
 * A calendar date: a Date (read at UTC, as the spreadsheet stored it), a
 * number (only a real spreadsheet number or date cell: its serial day), or
 * text as MM/DD/YYYY, MM-DD-YYYY or YYYY-MM-DD (a time after the date is
 * ignored). Null for anything else: a two-digit year (01/15/31 could be 1931
 * or 2031, and an expiry or a birth date must not be guessed), digits alone
 * in text (a CSV has no date cells, so "45678" is not read as a serial day),
 * and a day that does not exist.
 */
export function toIsoDate(c: RawCell): string | null {
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? null : isoOf(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
  if (typeof c === "number") return serialToIso(c);
  if (typeof c !== "string") return null;
  const s = stripTime(c);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return isoOf(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return isoOf(Number(m[3]), Number(m[1]), Number(m[2]));
  return null;
}

/** The earliest date a file may hold, and how far ahead (the forms have no range of their own for these dates). */
export const IMPORT_DATE_MIN = "1900-01-01";
export const IMPORT_DATE_YEARS_AHEAD = 50;

/** The latest date a file may hold: `today` (YYYY-MM-DD, the room's day) plus 50 years; February 29 becomes the 28th. */
export function importDateMax(today: string): string {
  const y = Number(today.slice(0, 4)) + IMPORT_DATE_YEARS_AHEAD;
  const md = today.slice(5, 10) === "02-29" ? "02-28" : today.slice(5, 10);
  return `${pad(y, 4)}-${md}`;
}

// ── Payment terms ──

const ON_RECEIPT = /^(due\s*(up)?on\s*receipt|(up)?on\s*receipt|due\s*at\s*receipt|receipt|c\.?\s*o\.?\s*d\.?|cash\s*on\s*delivery)$/i;

/**
 * Payment terms as the form's whole number of days: "Net 30", "net30",
 * "NET 15", "30 days", "Net 45 days", "30" → the days; "Due on receipt" and
 * "COD" → "0" (the form allows 0). Anything else is returned trimmed for the
 * form to refuse.
 */
export function paymentTermsDays(c: RawCell): string {
  if (typeof c === "number") return numberText(c);
  const s = cellText(c).trim();
  if (ON_RECEIPT.test(s)) return "0";
  const m = /^(?:net\s*-?\s*)?(\d{1,4})(?:\s*days?)?$/i.exec(s);
  return m ? String(Number(m[1])) : s;
}

// ── Choices ──

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The value of an option named by its value or its label, ignoring case, spaces and punctuation ("Dry Van", "dry_van"); null when none matches. */
export function matchOption(raw: string, options: readonly Option[]): string | null {
  const k = squash(raw);
  if (k === "") return null;
  return options.find((o) => squash(o.value) === k || squash(o.label) === k)?.value ?? null;
}

const STATE_BY_NAME = new Map(US_STATES.map((s) => [squash(s.name), s.code]));

/** A state as its two-letter code: "il", " IL ", "Illinois" → "IL". Anything else is returned upper-cased for the form to refuse. */
export function stateCode(raw: string): string {
  const s = raw.trim();
  return STATE_BY_NAME.get(squash(s)) ?? s.toUpperCase();
}

const YES = new Set(["yes", "y", "true", "t", "1", "x", "on", "banned", "✓", "✔"]);
const NO = new Set(["no", "n", "false", "f", "0", "off"]);

/** Yes or no: true, false, or null when the text is neither. */
export function toBool(c: RawCell): boolean | null {
  if (typeof c === "boolean") return c;
  if (typeof c === "number") return c === 1 ? true : c === 0 ? false : null;
  if (typeof c !== "string") return null;
  const s = c.trim().toLowerCase();
  return YES.has(s) ? true : NO.has(s) ? false : null;
}

/** A ZIP as text with its leading zeros: 2134 → "02134", 606011234 → "60601-1234", "2134" → "02134". Other text is returned trimmed. */
export function zipText(c: RawCell): string {
  const digits = typeof c === "number" ? (Number.isInteger(c) && c >= 0 ? String(c) : null) : typeof c === "string" && /^\d+$/.test(c.trim()) ? c.trim() : null;
  if (digits !== null) {
    if (digits.length <= 5 && digits.length >= 3) return digits.padStart(5, "0");
    if (digits.length >= 7 && digits.length <= 9) {
      const p = digits.padStart(9, "0");
      return `${p.slice(0, 5)}-${p.slice(5)}`;
    }
    return digits;
  }
  return typeof c === "string" ? c.trim() : cellText(c);
}

// ── One cell for one field ──

/**
 * The string the section's form parser reads for a cell of a field of `kind`
 * (`options` for an enum), or an error code from the forms' own list
 * (invalid, invalid_date, invalid_miles) or the import's own
 * (import_two_digit_year, import_date_range, import_formula_no_value,
 * import_not_number, import_not_whole_number). An
 * empty cell is "" (the field is not in the row). Values the form itself
 * checks (lengths, ranges, formats) pass through as text, so the form gives
 * its usual code. `today` (the room's day) bounds dates: from 1900-01-01 to
 * 50 years ahead.
 */
export function coerceCell(c: RawCell, kind: ValueKind, options?: readonly Option[], today?: string): Coerced {
  if (c !== null && typeof c === "object" && !(c instanceof Date)) return { error: "formula" in c ? "import_formula_no_value" : "invalid" };
  if (c === null || isBlank(c)) return { value: "" };
  switch (kind) {
    case "date": {
      if (hasTwoDigitYear(c)) return { error: "import_two_digit_year" };
      const iso = toIsoDate(c);
      if (!iso) return { error: "invalid_date" };
      if (iso < IMPORT_DATE_MIN || (today !== undefined && iso > importDateMax(today))) return { error: "import_date_range" };
      return { value: iso };
    }
    case "terms":
      return c instanceof Date || typeof c === "boolean" ? { error: "invalid" } : { value: paymentTermsDays(c) };
    case "bool": {
      const b = toBool(c);
      return b === null ? { error: "invalid" } : { value: b ? "true" : "" };
    }
    case "miles": {
      if (typeof c === "boolean" || c instanceof Date) return { error: "invalid_miles" };
      const n = toMiles(c);
      return n === null ? { error: "invalid_miles" } : { value: numberText(n) };
    }
    case "int":
    case "decimal": {
      // Not a number ("abc", "48 ft"), or a fraction for a whole-number field: the import's own sentence
      // with an example (view.ts cellErrorMessage), not the form's general "Check this value.".
      const notNumber = { error: kind === "int" ? "import_not_whole_number" : "import_not_number" };
      if (typeof c === "boolean" || c instanceof Date) return notNumber;
      const n = typeof c === "number" ? c : parseNumber(c);
      if (n === null || (kind === "int" && !Number.isInteger(n))) return notNumber;
      return { value: numberText(n) };
    }
    case "zip":
      return c instanceof Date || typeof c === "boolean" ? { error: "invalid_zip" } : { value: zipText(c) };
    case "enum": {
      if (c instanceof Date) return { error: "invalid" };
      const text = typeof c === "boolean" ? (c ? "Yes" : "No") : cellText(c);
      return { value: matchOption(text, options ?? []) ?? text.trim() };
    }
    case "state":
      return c instanceof Date ? { error: "invalid_state" } : { value: stateCode(cellText(c)) };
    case "tags":
      return {
        value: cellText(c)
          .split(/[;,\n]/)
          .map((t) => t.trim())
          .filter(Boolean)
          .join(", "),
      };
    case "code":
    case "vin":
    case "docket":
    case "phone":
    case "email":
    case "text":
      if (c instanceof Date) return kind === "text" ? { value: cellText(c) } : { error: "invalid" };
      return { value: cellText(c).trim() };
  }
}
