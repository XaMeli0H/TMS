// The trailer form's server-side schema. Pure.
import { parseForm, withPlausibleDates, type FieldSpec, type ParseResult } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { compactVin, UNIT_DATE_RANGES, unitColumns } from "@/lib/trucks/form";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import { EQUIPMENT_TYPES, TRAILER_STATUSES } from "./model";

/** Fields in spec order; the latest model year is next year in the room's calendar. */
export function trailerFormSchema(today: string) {
  return {
    unit_number: { kind: "code", required: true, max: 20 },
    status: { kind: "enum", values: TRAILER_STATUSES.map((s) => s.value), required: true },
    // Presets or the room's own names, "option:<uuid>" (0032): written as the column + its option id.
    equipment_type: { kind: "fleet_choice", values: EQUIPMENT_TYPES.map((t) => t.value), required: true },
    vin: { kind: "vin" },
    make: { kind: "text", max: 60 },
    year: { kind: "int", min: 1980, max: Number(today.slice(0, 4)) + 1 },
    plate_number: { kind: "text", max: 12 },
    plate_state: { kind: "state" },
    ownership: { kind: "fleet_choice", values: OWNERSHIP_OPTIONS.map((o) => o.value), required: true },
    vendor: { kind: "text", max: 100 },
    length_ft: { kind: "int", min: 10, max: 60 },
    annual_inspection_expires_on: { kind: "date" },
    registration_expires_on: { kind: "date" },
    registration_no_expiry: { kind: "bool" },
    notes: { kind: "text", max: 2000 },
  } satisfies Record<string, FieldSpec>;
}

/**
 * `today` is todayIn(room tz). Plate numbers are kept as printed, upper-cased.
 * The type and ownership pickers become their columns and option ids (unitColumns).
 */
export function parseTrailerForm(input: FormData | Record<string, string>, today: string): ParseResult {
  const r = withPlausibleDates(parseForm(compactVin(input), trailerFormSchema(today)), input, UNIT_DATE_RANGES, today);
  if (r.ok && typeof r.value.plate_number === "string") r.value.plate_number = r.value.plate_number.toUpperCase();
  return unitColumns(r, input, { equipment_type: "equipment_type_option_id", ownership: "ownership_option_id" });
}

/** The form's Home yard as posted: absent, a choice (null is None), or not a uuid. */
export type HomeYardField = { posted: false } | { posted: true; value: string | null } | { posted: true; error: "invalid" };

/**
 * The trailer's home yard (0041), kept out of trailerFormSchema: the spreadsheet import reads
 * the schema's keys and never sets a home yard. The form has the field only for sessions with
 * Places view, so a save without it (`posted: false`) must leave the stored value alone.
 * "" is None; anything else must be a uuid (lower-cased). Whether it names a live yard of the
 * room is for saveTrailer and the database to say.
 */
export function parseHomeYardField(input: FormData | Record<string, string>): HomeYardField {
  const raw = input instanceof FormData ? input.get("home_place_id") : Object.hasOwn(input, "home_place_id") ? input.home_place_id : null;
  if (raw === null || raw === undefined) return { posted: false };
  const s = typeof raw === "string" ? raw.trim() : null;
  if (s === "") return { posted: true, value: null };
  return s !== null && isUuid(s) ? { posted: true, value: s.toLowerCase() } : { posted: true, error: "invalid" };
}
