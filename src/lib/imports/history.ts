// Import › Loads (history): from the rows of a file to the loads the
// database function import_load_history writes (migration 0031,
// docs/superpowers/specs/2026-11-18-import-load-history-design.md). Pure: the
// preview and the apply run the same code on the server over the same file
// and a fresh read of the room's records; the apply never trusts what the
// browser was shown.
//
// Every row is a new closed load (New), a row with errors (Error), or a
// Conflict: its old load number is on another row of the file, or already on
// a live imported load of the room. Nothing is matched, filled or updated.
//
// Rules of a row (the design):
//  - dates in the room's time zone, a time optional (noon without one);
//    pickup not after delivery, at most 31 days apart; delivery not after
//    today, pickup not before five years ago;
//  - the customer, driver, truck and trailer are records of the room found by
//    their keys (no fuzzy matching): a live record before an archived one,
//    archived and inactive ones are fine for history; an unknown one is an
//    error that names it and says which section to import first;
//  - a delivered load has a driver and a truck; a cancelled one may not;
//  - money in whole cents up to $10,000,000 a charge (load_charges' check),
//    miles to the tenth from 0 to 10,000 (the loads form's range).
import { normalizeMcNumber } from "@/lib/customers/form";
import { errorMessage } from "@/lib/errors/messages";
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { US_STATES } from "@/lib/format/us";
import { timezoneForState } from "@/lib/places/timezone";
import { nameKey, normKey } from "./fields";
import { HISTORY_FIELDS, HISTORY_STATUS_OPTIONS } from "./history-fields";
import { editKey, type CellEdits, type RowLabel } from "./match";
import type { ImportRow, ImportTable } from "./table";
import { cellText, hasTwoDigitYear, isBlank, matchOption, numberText, parseNumber, serialToIso, stateCode, toMiles, type RawCell } from "./values";

/** A charge's ceiling in cents (load_charges_amount_cents_max, 0008). */
export const MAX_CHARGE_CENTS = 1_000_000_000;
/** Miles of a load (the loads form and the table's check). */
export const MAX_LOAD_MILES = 10_000;
/** The longest a load may take from pickup to delivery, in days. */
export const MAX_TRIP_DAYS = 31;
/** How far back history goes, in years. */
export const MAX_HISTORY_YEARS = 5;
/** The hour a date without a time is read at: noon keeps the day the same in every US zone. */
export const DEFAULT_TIME = "12:00";

export type HistoryStatus = (typeof HISTORY_STATUS_OPTIONS)[number]["value"];

/** The room's records a file is matched against (archived ones included), and its live imported loads. */
export interface HistoryRefs {
  customers: readonly { id: string; name: string; mc_number: string | null; archived_at: string | null }[];
  drivers: readonly { id: string; driver_number: string; first_name: string; last_name: string; archived_at: string | null }[];
  trucks: readonly { id: string; unit_number: string; archived_at: string | null }[];
  trailers: readonly { id: string; unit_number: string; archived_at: string | null }[];
  /** Live imported loads: their old number and ours. */
  imported: readonly { legacy_load_number: string; load_number: string }[];
}

/** One row as import_load_history takes it (0031). */
export interface HistoryLoad {
  row: number;
  legacy: string;
  customer_id: string;
  customer_ref: string | null;
  status: HistoryStatus;
  driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  pickup_at: string;
  delivery_at: string;
  pickup_city: string;
  pickup_state: string;
  pickup_tz: string;
  delivery_city: string;
  delivery_state: string;
  delivery_tz: string;
  linehaul_cents: number | null;
  fuel_surcharge_cents: number | null;
  other_cents: number | null;
  loaded_mi: number | null;
  empty_mi: number | null;
}

export interface HistoryCellError {
  field: string;
  code: string;
  /** The cell's text as the file (or the edit) has it. */
  value: string;
  /** The sentence the preview shows. */
  message: string;
}

export interface HistoryRow {
  rowNumber: number;
  label: Extract<RowLabel, "new" | "conflict" | "error">;
  /** "H-1001 · Joliet, IL to Denver, CO". */
  record: string;
  errors: HistoryCellError[];
  conflict: string | null;
  values: HistoryLoad | null;
}

export interface HistoryPlan {
  rows: HistoryRow[];
  counts: Record<RowLabel, number>;
}

const pad = (n: number) => String(n).padStart(2, "0");
const STATES = new Set(US_STATES.map((s) => s.code));

// ── Dates with an optional time ──

export type DayTime = { date: string; time: string | null };

/** "8:30 PM", "20:30", "08:30:15" → "20:30"; null when it is not a time of day. */
export function timeOfDay(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap]\.?m\.?)?$/i.exec(raw.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const mi = Number(m[2]);
  if (mi > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    const pm = m[3].toLowerCase().startsWith("p");
    h = (h % 12) + (pm ? 12 : 0);
  } else if (h > 23) return null;
  return `${pad(h)}:${pad(mi)}`;
}

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/**
 * A day and, when the cell says one, a time: a date cell (a time other than
 * midnight is taken; midnight reads as no time, as a spreadsheet stores a date
 * alone), a spreadsheet day number with or without a fraction, or text
 * "MM/DD/YYYY" or "YYYY-MM-DD" with an optional time ("8:30 AM", "14:05",
 * "T14:05:00"). A two-digit year is refused (import_two_digit_year); anything
 * else that is not a real day is invalid_date. Empty: null.
 */
export function readDayTime(c: RawCell): DayTime | { error: string } | null {
  if (c === null || isBlank(c)) return null;
  if (c instanceof Date) {
    if (Number.isNaN(c.getTime())) return { error: "invalid_date" };
    const date = isoOf(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate());
    if (!date) return { error: "invalid_date" };
    const h = c.getUTCHours();
    const mi = c.getUTCMinutes();
    return { date, time: h === 0 && mi === 0 ? null : `${pad(h)}:${pad(mi)}` };
  }
  if (typeof c === "number") {
    const date = serialToIso(c);
    if (!date) return { error: "invalid_date" };
    const minutes = Math.round((c - Math.floor(c)) * 1440);
    return { date, time: minutes === 0 || minutes >= 1440 ? null : `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` };
  }
  if (typeof c !== "string") return { error: "invalid_date" };
  if (hasTwoDigitYear(c)) return { error: "import_two_digit_year" };
  const m = /^\s*(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}))(?:(?:T|\s+)(.+?))?\s*(?:Z|[+-]\d{2}:?\d{2})?\s*$/i.exec(c);
  if (!m) return { error: "invalid_date" };
  if (m[6] !== undefined && m[6].length !== 4) return { error: "import_two_digit_year" };
  const date = m[1] ? isoOf(Number(m[1]), Number(m[2]), Number(m[3])) : isoOf(Number(m[6]), Number(m[4]), Number(m[5]));
  if (!date) return { error: "invalid_date" };
  if (m[7] === undefined) return { date, time: null };
  const time = timeOfDay(m[7]);
  return time ? { date, time } : { error: "invalid_date" };
}

/** Days from ISO day `a` to ISO day `b`. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The ISO day `years` before `today` (February 29 becomes the 28th). */
export function yearsBefore(today: string, years: number): string {
  const y = Number(today.slice(0, 4)) - years;
  const md = today.slice(5) === "02-29" ? "02-28" : today.slice(5);
  return `${y}-${md}`;
}

// ── Money and miles ──

/** Dollars as whole cents ("$2,450.00", 2450, "(12)" is negative): the cents, or an error code. Empty: null. */
export function readCents(c: RawCell): number | { error: string } | null {
  if (c === null || isBlank(c)) return null;
  const n = typeof c === "number" ? c : typeof c === "string" ? parseNumber(c) : null;
  if (n === null || !Number.isFinite(n)) return { error: "invalid_money" };
  const cents = Math.round(n * 100);
  if (cents < 0) return { error: "invalid_money" };
  if (cents > MAX_CHARGE_CENTS) return { error: "out_of_range" };
  return cents;
}

export function readMiles(c: RawCell): number | { error: string } | null {
  if (c === null || isBlank(c)) return null;
  if (typeof c === "boolean" || c instanceof Date) return { error: "invalid_miles" };
  const n = toMiles(c);
  if (n === null) return { error: "invalid_miles" };
  if (n < 0 || n > MAX_LOAD_MILES) return { error: "out_of_range" };
  return n;
}

// ── Records ──

type Ref = { id: string; archived_at: string | null };
type Found = { id: string } | { error: "unknown" | "several" };

/** A live match before an archived one; two of the same kind are "several". */
function pick(hits: readonly Ref[]): Found {
  const live = hits.filter((h) => h.archived_at === null);
  if (live.length === 1) return { id: live[0].id };
  if (live.length > 1) return { error: "several" };
  if (hits.length === 1) return { id: hits[0].id };
  return { error: hits.length > 1 ? "several" : "unknown" };
}

const mcKey = (raw: string): string | null => {
  const d = normalizeMcNumber(raw);
  return d === null ? null : d.replace(/^0+(?=\d)/, "");
};

/** The matchers of a room's records, built once per plan. */
export function historyIndex(refs: HistoryRefs) {
  const group = <T extends Ref>(rows: readonly T[], key: (r: T) => string | null) => {
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = key(r);
      if (k !== null) m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const customersByName = group(refs.customers, (c) => normKey(c.name));
  const customersByMc = group(refs.customers, (c) => (c.mc_number ? mcKey(c.mc_number) : null));
  const driversByNumber = group(refs.drivers, (d) => normKey(d.driver_number));
  const driversByName = group(refs.drivers, (d) => nameKey(d.first_name, d.last_name));
  const trucks = group(refs.trucks, (t) => normKey(t.unit_number));
  const trailers = group(refs.trailers, (t) => normKey(t.unit_number));
  const imported = new Map(refs.imported.map((l) => [legacyKey(l.legacy_load_number), l.load_number]));
  return {
    customer(raw: string): Found {
      const byName = customersByName.get(normKey(raw) ?? "") ?? [];
      if (byName.length > 0) return pick(byName);
      const mc = /^\s*(mc[\s#:-]*)?\d{1,8}\s*$/i.test(raw) ? mcKey(raw) : null;
      return pick(mc ? (customersByMc.get(mc) ?? []) : []);
    },
    driver(raw: string): Found {
      const byNumber = driversByNumber.get(normKey(raw) ?? "") ?? [];
      if (byNumber.length > 0) return pick(byNumber);
      return pick(driversByName.get(nameKey(raw, "") ?? "") ?? []);
    },
    truck: (raw: string): Found => pick(trucks.get(normKey(raw) ?? "") ?? []),
    trailer: (raw: string): Found => pick(trailers.get(normKey(raw) ?? "") ?? []),
    /** Our number of the live imported load with this old number, or null. */
    imported: (legacy: string): string | null => imported.get(legacyKey(legacy)) ?? null,
  };
}

/** Old load numbers compare without case and surrounding spaces (the database's lower(legacy_load_number)). */
export const legacyKey = (s: string) => s.trim().toLowerCase();

const SECTION_OF: Record<"customer" | "driver" | "truck" | "trailer", string> = { customer: "customers", driver: "drivers", truck: "trucks", trailer: "trailers" };

/** "Customer \"Acme\" is not in TMS. Import customers first, or check the spelling." */
export function refMessage(kind: keyof typeof SECTION_OF, value: string, error: "unknown" | "several"): string {
  const what = kind.charAt(0).toUpperCase() + kind.slice(1);
  if (error === "several") return `More than one ${kind} matches "${value}". Use the ${kind === "customer" ? "MC number" : kind === "driver" ? "driver number" : "unit number"} instead.`;
  return `${what} "${value}" is not in TMS. Import ${SECTION_OF[kind]} first, or check the spelling.`;
}

/** The sentence of a cell error of this section. */
export function historyCellMessage(field: string, code: string): string {
  if (code === "invalid" && field === "status") return `Use one of: ${HISTORY_STATUS_OPTIONS.map((o) => o.label).join(", ")}.`;
  if (code === "required" && (field === "driver" || field === "truck")) return "Required for a delivered load.";
  if (code === "too_long") return field === "old_load_number" ? "Keep it under 50 characters." : field === "customer_ref" ? "Keep it under 100 characters." : "Keep it under 100 characters.";
  if (code === "out_of_range") return field.endsWith("_miles") ? `Use miles from 0 to ${MAX_LOAD_MILES.toLocaleString("en-US")}.` : "Use an amount up to $10,000,000.";
  if (code === "import_delivery_before_pickup") return "Delivery is before pickup.";
  if (code === "import_trip_too_long") return `Delivery is more than ${MAX_TRIP_DAYS} days after pickup.`;
  if (code === "import_date_too_old") return `Use a date within the last ${MAX_HISTORY_YEARS} years.`;
  if (code === "invalid_date") return "Enter a real date, for example 03/15/2026 or 03/15/2026 8:30 AM.";
  return errorMessage(code);
}

/** "H-1001 · Joliet, IL to Denver, CO" from what the row says. */
function describe(text: Record<string, string>, rowNumber: number): string {
  const place = (city: string, state: string) => [city.trim(), state.trim().toUpperCase()].filter(Boolean).join(", ");
  const from = place(text.pickup_city ?? "", text.pickup_state ?? "");
  const to = place(text.delivery_city ?? "", text.delivery_state ?? "");
  const lane = from || to ? `${from || "—"} to ${to || "—"}` : "";
  return [(text.old_load_number ?? "").trim(), lane].filter(Boolean).join(" · ") || `Row ${rowNumber}`;
}

/**
 * The plan of a Loads (history) file. `today` is todayIn(room tz) and `tz`
 * the room's zone: the file's dates and times are read in it.
 */
export function planHistory(table: ImportTable, refs: HistoryRefs, today: string, tz: string, edits: CellEdits = {}): HistoryPlan {
  if (table.section !== "loads") throw new Error(`planHistory: ${table.section} is not the load history`);
  const index = historyIndex(refs);
  const oldest = yearsBefore(today, MAX_HISTORY_YEARS);

  const read = table.rows.map((row) => readRow(table, row, edits));
  // The same old number on two rows of the file: a conflict for each of them.
  const byLegacy = new Map<string, number[]>();
  for (const r of read) {
    const k = legacyKey(r.text.old_load_number ?? "");
    if (k !== "") byLegacy.set(k, [...(byLegacy.get(k) ?? []), r.row.rowNumber]);
  }

  const rows = read.map((r): HistoryRow => {
    const { row, text, cell } = r;
    const errors: HistoryCellError[] = [];
    const fail = (field: string, code: string, message?: string) => {
      if (!errors.some((e) => e.field === field)) errors.push({ field, code, value: text[field] ?? "", message: message ?? historyCellMessage(field, code) });
    };
    const str = (field: string, max: number, required: boolean): string | null => {
      const v = (text[field] ?? "").trim();
      if (v === "") {
        if (required) fail(field, "required");
        return null;
      }
      if (v.length > max) fail(field, "too_long");
      return v;
    };

    const legacy = str("old_load_number", 50, true);
    const customerRef = str("customer_ref", 100, false);
    const pickupCity = str("pickup_city", 100, true);
    const deliveryCity = str("delivery_city", 100, true);
    const state = (field: string): string | null => {
      const v = (text[field] ?? "").trim();
      if (v === "") return (fail(field, "required"), null);
      const code = stateCode(v);
      return STATES.has(code) ? code : (fail(field, "invalid_state"), null);
    };
    const pickupState = state("pickup_state");
    const deliveryState = state("delivery_state");

    const day = (field: string): DayTime | null => {
      const d = readDayTime(cell(field));
      if (d === null) return (fail(field, "required"), null);
      if ("error" in d) return (fail(field, d.error), null);
      return d;
    };
    const pickup = day("pickup_date");
    const delivery = day("delivery_date");

    const money = (field: string): number | null => {
      const v = readCents(cell(field));
      if (v !== null && typeof v === "object") return (fail(field, v.error), null);
      return v;
    };
    const linehaul = money("linehaul");
    const fsc = money("fuel_surcharge");
    const other = money("other_charges");
    const miles = (field: string): number | null => {
      const v = readMiles(cell(field));
      if (v !== null && typeof v === "object") return (fail(field, v.error), null);
      return v;
    };
    const loaded = miles("loaded_miles");
    const empty = miles("empty_miles");

    let status: HistoryStatus = "delivered";
    const statusText = (text.status ?? "").trim();
    if (statusText !== "") {
      const s = matchOption(statusText, HISTORY_STATUS_OPTIONS);
      if (s === "delivered" || s === "cancelled") status = s;
      else fail("status", "invalid");
    }

    const ref = (field: "customer" | "driver" | "truck" | "trailer", required: boolean): string | null => {
      const v = (text[field] ?? "").trim();
      if (v === "") {
        if (required) fail(field, "required");
        return null;
      }
      const found = index[field](v);
      if ("error" in found) return (fail(field, found.error === "unknown" ? "import_unknown_record" : "import_several_records", refMessage(field, v, found.error)), null);
      return found.id;
    };
    const customerId = ref("customer", true);
    const driverId = ref("driver", status === "delivered");
    const truckId = ref("truck", status === "delivered");
    const trailerId = ref("trailer", false);

    // The days, in the room's calendar.
    if (pickup && delivery) {
      if (delivery.date < pickup.date || (delivery.date === pickup.date && (delivery.time ?? DEFAULT_TIME) < (pickup.time ?? DEFAULT_TIME))) fail("delivery_date", "import_delivery_before_pickup");
      else if (daysBetween(pickup.date, delivery.date) > MAX_TRIP_DAYS) fail("delivery_date", "import_trip_too_long");
    }
    if (delivery && delivery.date > today) fail("delivery_date", "date_in_future");
    if (pickup && pickup.date > today) fail("pickup_date", "date_in_future");
    if (pickup && pickup.date < oldest) fail("pickup_date", "import_date_too_old");
    const at = (d: DayTime | null, field: string): string | null => {
      if (!d) return null;
      const iso = zonedTimeToUtc(`${d.date}T${d.time ?? DEFAULT_TIME}`, tz);
      return iso ?? (fail(field, "invalid_date"), null);
    };
    const pickupAt = at(pickup, "pickup_date");
    const deliveryAt = at(delivery, "delivery_date");

    const record = describe(text, row.rowNumber);
    const base = { rowNumber: row.rowNumber, record, conflict: null, values: null };
    if (errors.length > 0) {
      const order = HISTORY_FIELDS.map((f) => f.key);
      return { ...base, label: "error", errors: errors.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field)) };
    }
    const others = (byLegacy.get(legacyKey(legacy!)) ?? []).filter((n) => n !== row.rowNumber);
    if (others.length > 0) {
      return { ...base, label: "conflict", errors: [], conflict: `Another row of this file has the same old load number (row${others.length === 1 ? "" : "s"} ${others.slice(0, 5).join(", ")}${others.length > 5 ? "…" : ""}).` };
    }
    const ours = index.imported(legacy!);
    if (ours) return { ...base, label: "conflict", errors: [], conflict: `Already in TMS as load ${ours}.` };

    const pickupTz = timezoneForState(pickupState!) ?? tz;
    const deliveryTz = timezoneForState(deliveryState!) ?? tz;
    return {
      ...base,
      label: "new",
      errors: [],
      values: {
        row: row.rowNumber,
        legacy: legacy!,
        customer_id: customerId!,
        customer_ref: customerRef,
        status,
        driver_id: driverId,
        truck_id: truckId,
        trailer_id: trailerId,
        pickup_at: pickupAt!,
        delivery_at: deliveryAt!,
        pickup_city: pickupCity!.replace(/\s+/g, " "),
        pickup_state: pickupState!,
        pickup_tz: pickupTz,
        delivery_city: deliveryCity!.replace(/\s+/g, " "),
        delivery_state: deliveryState!,
        delivery_tz: deliveryTz,
        linehaul_cents: linehaul,
        fuel_surcharge_cents: fsc,
        other_cents: other,
        loaded_mi: loaded,
        empty_mi: empty,
      },
    };
  });

  const counts: Record<RowLabel, number> = { new: 0, same: 0, fill: 0, update: 0, conflict: 0, error: 0 };
  for (const r of rows) counts[r.label]++;
  return { rows, counts };
}

/** A row's cells (edits first) as raw cells and as text. */
function readRow(table: ImportTable, row: ImportRow, edits: CellEdits) {
  const raw: Record<string, RawCell> = {};
  const text: Record<string, string> = {};
  for (const f of HISTORY_FIELDS) {
    const k = editKey(row.rowNumber, f.key);
    const edited = Object.hasOwn(edits, k) ? edits[k] : undefined;
    if (edited === undefined && !table.fields.includes(f.key)) continue;
    const c: RawCell = edited !== undefined ? edited : (row.cells[f.key] ?? null);
    // A formula without a saved result or a spreadsheet error is text that no rule accepts.
    raw[f.key] = c !== null && typeof c === "object" && !(c instanceof Date) ? cellText(c) : c;
    text[f.key] = typeof raw[f.key] === "number" ? numberText(raw[f.key] as number) : cellText(raw[f.key]);
  }
  return { row, text, cell: (field: string): RawCell => raw[field] ?? null };
}
