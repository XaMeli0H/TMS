// The truck form's server-side schema. Pure.
import { parseForm, withPlausibleDates, type FieldSpec, type FormState, type ParseResult } from "@/lib/masterdata/form";
import { OWNERSHIP_OPTIONS, TRUCK_STATUSES } from "./model";

/** Fields in spec order; the latest model year is next year in the room's calendar. */
export function truckFormSchema(today: string) {
  return {
    unit_number: { kind: "code", required: true, max: 20 },
    status: { kind: "enum", values: TRUCK_STATUSES.map((s) => s.value), required: true },
    vin: { kind: "vin" },
    make: { kind: "text", max: 60 },
    model: { kind: "text", max: 60 },
    year: { kind: "int", min: 1980, max: Number(today.slice(0, 4)) + 1 },
    plate_number: { kind: "text", max: 12 },
    plate_state: { kind: "state" },
    ownership: { kind: "enum", values: OWNERSHIP_OPTIONS.map((o) => o.value), required: true },
    vendor: { kind: "text", max: 100 },
    odometer_mi: { kind: "decimal", min: 0, max: 9_999_999, scale: 1, invalid: "invalid_miles" },
    annual_inspection_expires_on: { kind: "date" },
    registration_expires_on: { kind: "date" },
    external_vehicle_id: { kind: "text", max: 64 },
    notes: { kind: "text", max: 2000 },
  } satisfies Record<string, FieldSpec>;
}

/** The unit's expiry dates and their plausible range (ACC-6): from 1990 to today + 30 years. Trailers share it. */
export const UNIT_DATE_RANGES = { annual_inspection_expires_on: "expiry", registration_expires_on: "expiry" } as const;

/** `today` is todayIn(room tz). Plate numbers are kept as printed, upper-cased. */
export function parseTruckForm(input: FormData | Record<string, string>, today: string): ParseResult {
  const r = withPlausibleDates(parseForm(compactVin(input), truckFormSchema(today)), input, UNIT_DATE_RANGES, today);
  if (r.ok && typeof r.value.plate_number === "string") r.value.plate_number = r.value.plate_number.toUpperCase();
  return r;
}

// ── Fix wave D: a VIN is one vehicle ──

/**
 * The VIN input's maxlength: room for a VIN pasted with spaces and dashes
 * ("1FUJ-GLDR5-CSBK-1234"), which the server removes (R-7); 17 would cut it.
 */
export const VIN_INPUT_MAX = 25;

/**
 * The input with the VIN's spaces and dashes removed ("1FU JHH-DR2 NLM K1234"
 * is the VIN 1FUJHHDR2NLMK1234; the parser then upper-cases it), so a VIN
 * typed or pasted that way is the same VIN to the check and the unique key
 * (R-7). Other fields are untouched.
 */
export function compactVin<T extends FormData | Record<string, string>>(input: T): T {
  const vin = input instanceof FormData ? input.get("vin") : input.vin;
  if (typeof vin !== "string" || !/[\s-]/.test(vin)) return input;
  const compact = vin.replace(/[\s-]+/g, "");
  if (!(input instanceof FormData)) return { ...input, vin: compact };
  const copy = new FormData();
  for (const [k, v] of input) copy.append(k, v);
  copy.set("vin", compact);
  return copy as T;
}

/**
 * A save refused by the VIN's unique key says which kind of unit has it,
 * under the VIN field ("Another truck has this VIN."): `code` replaces the
 * generic "duplicate" of fieldErrorFromPg. Anything else is returned as is.
 */
export function withVinTaken(state: FormState, code: string): FormState {
  if (state.fieldErrors?.vin !== "duplicate") return state;
  return { ...state, fieldErrors: { ...state.fieldErrors, vin: code } };
}

/** The restore refusal of a unit whose VIN another live unit now has; null for any other result. */
export function restoreVinRefusal(state: FormState, archived: boolean, code: string): string | null {
  return !archived && !state.error && state.fieldErrors?.vin === "duplicate" ? code : null;
}
