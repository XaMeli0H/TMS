// The Fleet One (Pilot) transaction report → fuel card lines (migration 0043).
// Pure: the action, the screen and the tests import it.
//
// The report is a CSV with a header row (Card #, Tran Date, Invoice, Unit,
// Driver Name, Odometer, Location Name, City, State/ Prov, Fees, Item, Unit
// Price, Qty, Amt, DB, Currency) and a trailing comma on every line. Item
// ULSD is diesel (fuel), DEFD is DEF; Qty is gallons; Amt is what was paid
// for the item after the card's discount (Unit Price is the discounted price
// per gallon); Fees is the card's fee on the line, added to the expense. One
// invoice may hold a ULSD and a DEFD line: the key of a line is
// "<invoice>:<item>". The Excel export of the same report carries the same
// lines plus the retail price and the discount; only the CSV is read.

/** At most this many lines per file (import_fuel_card_lines refuses more). */
export const MAX_FUEL_LINES = 5000;
/** At most this many bytes per file (a server action's body is 1 MB). */
export const MAX_FUEL_FILE_BYTES = 900_000;
/** The oldest day an expense may have, in years before today (guard_unit_expense). */
const MAX_AGE_YEARS = 5;

export type FuelCardKind = "fuel" | "def";

/** One line of the report, as import_fuel_card_lines takes it (truck_id set by matchTrucks). */
export type FuelCardLine = {
  external_ref: string;
  occurred_on: string;
  kind: FuelCardKind;
  unit_label: string;
  card_ref: string | null;
  driver_name: string | null;
  vendor: string | null;
  city: string | null;
  state: string | null;
  gallons: number;
  amount_cents: number;
  fee_cents: number;
  odometer_mi: number | null;
  truck_id: string | null;
};

/** A line of the file left out, by its row number in the file (the header is row 1). */
export type SkippedLine = { row: number; reason: string };

export type ParsedReport = { ok: true; lines: FuelCardLine[]; skipped: SkippedLine[] } | { ok: false; error: "fuel_file_not_report" | "fuel_file_empty" | "fuel_lines_too_many" };

const ITEM_KIND: Readonly<Record<string, FuelCardKind>> = { ULSD: "fuel", DEFD: "def" };

/** The columns read, by the header's name with only letters and digits, lower case. */
const COLUMNS = {
  card: "card",
  date: "trandate",
  invoice: "invoice",
  unit: "unit",
  driver: "drivername",
  odometer: "odometer",
  location: "locationname",
  city: "city",
  state: "stateprov",
  fees: "fees",
  item: "item",
  qty: "qty",
  amt: "amt",
} as const;
const REQUIRED: readonly (keyof typeof COLUMNS)[] = ["date", "invoice", "unit", "item", "qty", "amt"];

const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A cell trimmed and cut to `max` characters; empty is null. */
function text(v: string | undefined, max: number): string | null {
  const t = (v ?? "").trim().replace(/\s+/g, " ");
  return t === "" ? null : t.slice(0, max);
}

/** "651.68" → 65168; "0.5" → 50; "1,234.5" → 123450. Null when not a plain amount with at most two decimals. */
export function toCents(v: string | undefined): number | null {
  const t = (v ?? "").trim().replace(/[$,]/g, "");
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] === "-" ? -cents : cents;
}

/** A decimal number with at most `places` decimals, else null. */
function decimal(v: string | undefined, places: number): number | null {
  const t = (v ?? "").trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** "2026-11-23" or "11/23/2026" → "2026-11-23"; null when not a real day. */
export function reportDay(v: string | undefined): string | null {
  const t = (v ?? "").trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) [y, m, d] = [Number(r[3]), Number(r[1]), Number(r[2])];
  else return null;
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return null;
  return isoDay(y, m, d);
}

/** "YYYY-MM-DD" of a calendar day (no clock, no zone). */
const isoDay = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The day `years` before `today` (both "YYYY-MM-DD"). */
function yearsBefore(today: string, years: number): string {
  const [y, m, d] = today.split("-").map(Number);
  // February 29 a leap year back is March 1 (the day after February 28), as Date.UTC rolls it.
  const at = new Date(Date.UTC(y - years, m - 1, d));
  return isoDay(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

/**
 * The report's lines (rows: the CSV's cells, the header first) for a room
 * whose today is `today`. A line that is not fuel or DEF, a credit, a day
 * after today or older than five years, or a second line with the same key
 * is skipped with its reason; a file without the report's columns is
 * fuel_file_not_report.
 */
export function parseFleetOneReport(rows: readonly (readonly string[])[], today: string): ParsedReport {
  const header = rows[0];
  if (!header) return { ok: false, error: "fuel_file_empty" };
  const index = new Map(header.map((h, i) => [headerKey(h), i] as const));
  if (REQUIRED.some((c) => !index.has(COLUMNS[c]))) return { ok: false, error: "fuel_file_not_report" };
  const cell = (row: readonly string[], c: keyof typeof COLUMNS) => {
    const i = index.get(COLUMNS[c]);
    return i === undefined ? undefined : row[i];
  };
  const oldest = yearsBefore(today, MAX_AGE_YEARS);
  const lines: FuelCardLine[] = [];
  const skipped: SkippedLine[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.every((v) => v.trim() === "")) continue;
    const at = i + 1;
    const skip = (reason: string) => skipped.push({ row: at, reason });
    const item = (cell(row, "item") ?? "").trim().toUpperCase();
    const kind = ITEM_KIND[item];
    if (!kind) {
      skip(item === "" ? "No item" : `Item ${item} is not fuel or DEF`);
      continue;
    }
    const invoice = (cell(row, "invoice") ?? "").trim();
    if (!/^[A-Za-z0-9-]{1,40}$/.test(invoice)) {
      skip("No invoice number");
      continue;
    }
    const day = reportDay(cell(row, "date"));
    if (day === null) {
      skip("The date is not a date");
      continue;
    }
    if (day > today) {
      skip("The date is after today");
      continue;
    }
    if (day < oldest) {
      skip("The date is more than 5 years ago");
      continue;
    }
    const gallons = decimal(cell(row, "qty"), 3);
    if (gallons === null || gallons <= 0 || gallons > 100_000) {
      skip("The gallons are not a quantity above zero");
      continue;
    }
    const amt = toCents(cell(row, "amt"));
    const fee = (cell(row, "fees") ?? "").trim() === "" ? 0 : toCents(cell(row, "fees"));
    if (amt === null || fee === null || fee < 0) {
      skip("The amount is not an amount");
      continue;
    }
    if (amt <= 0) {
      skip("A credit or a zero amount");
      continue;
    }
    const total = amt + fee;
    if (total > 100_000_000) {
      skip("The amount is too large");
      continue;
    }
    const ref = `${invoice}:${item}`;
    if (seen.has(ref)) {
      skip(`Invoice ${invoice} ${item} is twice in the file`);
      continue;
    }
    seen.add(ref);
    const odometer = decimal(cell(row, "odometer"), 1);
    const state = (cell(row, "state") ?? "").trim().toUpperCase();
    lines.push({
      external_ref: ref,
      occurred_on: day,
      kind,
      unit_label: (cell(row, "unit") ?? "").trim().toUpperCase().slice(0, 20),
      card_ref: text(cell(row, "card"), 30),
      driver_name: text(cell(row, "driver"), 120),
      vendor: text(cell(row, "location"), 120),
      city: text(cell(row, "city"), 80),
      state: /^[A-Z]{2}$/.test(state) ? state : null,
      gallons,
      amount_cents: total,
      fee_cents: fee,
      odometer_mi: odometer !== null && odometer > 0 && odometer <= 9_999_999 ? odometer : null,
      truck_id: null,
    });
  }
  if (lines.length + skipped.length === 0) return { ok: false, error: "fuel_file_empty" };
  if (lines.length > MAX_FUEL_LINES) return { ok: false, error: "fuel_lines_too_many" };
  return { ok: true, lines, skipped };
}

/** A unit label as compared with a truck's unit number: upper case, no spaces, no leading zeros ("024" → "24"). */
export function unitKey(v: string): string {
  const t = v.trim().toUpperCase().replace(/\s+/g, "");
  return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, "") : t;
}

/**
 * Each line with the live truck whose unit number is its unit label (leading
 * zeros ignored on both sides). Two trucks with the same key match neither:
 * the line stays open for a person to assign.
 */
export function matchTrucks(lines: readonly FuelCardLine[], trucks: readonly { id: string; unit_number: string }[]): FuelCardLine[] {
  const byKey = new Map<string, string | null>();
  for (const t of trucks) {
    const k = unitKey(t.unit_number);
    byKey.set(k, byKey.has(k) ? null : t.id);
  }
  return lines.map((l) => ({ ...l, truck_id: l.unit_label === "" ? null : (byKey.get(unitKey(l.unit_label)) ?? null) }));
}

/** The open lines grouped by unit label, each group's lines by day; the groups by label. */
export type OpenUnit<L> = { unit_label: string; lines: L[]; gallons: number; amount_cents: number; first: string; last: string };
export function groupOpenLines<L extends { unit_label: string; occurred_on: string; gallons: number | string; amount_cents: number }>(lines: readonly L[]): OpenUnit<L>[] {
  const groups = new Map<string, L[]>();
  for (const l of lines) groups.set(l.unit_label, [...(groups.get(l.unit_label) ?? []), l]);
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
    .map(([unit_label, ls]) => {
      const days = ls.map((l) => l.occurred_on).sort();
      return {
        unit_label,
        lines: [...ls].sort((a, b) => a.occurred_on.localeCompare(b.occurred_on)),
        gallons: Math.round(ls.reduce((s, l) => s + Number(l.gallons), 0) * 1000) / 1000,
        amount_cents: ls.reduce((s, l) => s + l.amount_cents, 0),
        first: days[0],
        last: days[days.length - 1],
      };
    });
}
