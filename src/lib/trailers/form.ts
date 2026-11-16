// The trailer form's server-side schema. Pure.
import { parseForm, withPlausibleDates, type FieldSpec, type ParseResult } from "@/lib/masterdata/form";
import { compactVin, UNIT_DATE_RANGES } from "@/lib/trucks/form";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import { EQUIPMENT_TYPES, TRAILER_STATUSES } from "./model";

/** Fields in spec order; the latest model year is next year in the room's calendar. */
export function trailerFormSchema(today: string) {
  return {
    unit_number: { kind: "code", required: true, max: 20 },
    status: { kind: "enum", values: TRAILER_STATUSES.map((s) => s.value), required: true },
    equipment_type: { kind: "enum", values: EQUIPMENT_TYPES.map((t) => t.value), required: true },
    vin: { kind: "vin" },
    make: { kind: "text", max: 60 },
    year: { kind: "int", min: 1980, max: Number(today.slice(0, 4)) + 1 },
    plate_number: { kind: "text", max: 12 },
    plate_state: { kind: "state" },
    ownership: { kind: "enum", values: OWNERSHIP_OPTIONS.map((o) => o.value), required: true },
    vendor: { kind: "text", max: 100 },
    length_ft: { kind: "int", min: 10, max: 60 },
    annual_inspection_expires_on: { kind: "date" },
    registration_expires_on: { kind: "date" },
    notes: { kind: "text", max: 2000 },
  } satisfies Record<string, FieldSpec>;
}

/** `today` is todayIn(room tz). Plate numbers are kept as printed, upper-cased. */
export function parseTrailerForm(input: FormData | Record<string, string>, today: string): ParseResult {
  const r = withPlausibleDates(parseForm(compactVin(input), trailerFormSchema(today)), input, UNIT_DATE_RANGES, today);
  if (r.ok && typeof r.value.plate_number === "string") r.value.plate_number = r.value.plate_number.toUpperCase();
  return r;
}
