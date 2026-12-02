// The driver form's server-side schema. Pure.
import { parseForm, withPlausibleDates, type FieldSpec, type ParseResult } from "@/lib/masterdata/form";
import { DRIVER_STATUSES, DRIVER_TYPES } from "./model";

/** Fields in spec order. References (team, fleet manager) are uuids here; the action checks they were offered. */
export const DRIVER_FORM_SCHEMA = {
  driver_number: { kind: "code", required: true, max: 20 },
  first_name: { kind: "text", required: true, max: 60 },
  last_name: { kind: "text", required: true, max: 60 },
  status: { kind: "enum", values: DRIVER_STATUSES.map((s) => s.value), required: true },
  driver_type: { kind: "enum", values: DRIVER_TYPES.map((t) => t.value), required: true },
  phone: { kind: "phone" },
  email: { kind: "email" },
  team_id: { kind: "uuid" },
  fleet_manager_member_id: { kind: "uuid" },
  cdl_number: { kind: "text", max: 30 },
  cdl_state: { kind: "state" },
  cdl_expires_on: { kind: "date" },
  medical_card_expires_on: { kind: "date" },
  hired_on: { kind: "date" },
  terminated_on: { kind: "date" },
  home_city: { kind: "text", max: 100 },
  home_state: { kind: "state" },
  external_driver_id: { kind: "text", max: 64 },
  notes: { kind: "text", max: 2000 },
} satisfies Record<string, FieldSpec>;

/** The driver's dates held to a plausible range (ACC-6): the papers' expiry from 1990 to today + 30 years, the hire day from 1950 to today. */
export const DRIVER_DATE_RANGES = { cdl_expires_on: "expiry", medical_card_expires_on: "expiry", hired_on: "happened" } as const;

/** A terminated driver needs a termination date: the one rule of a driver's status the form and the row's status menu share (the database holds it too). */
export function terminationDateMissing(status: string, terminatedOn: string | null | undefined): boolean {
  return status === "terminated" && (terminatedOn ?? "").trim() === "";
}

/**
 * Parses the driver form. CDL numbers are kept as printed, upper-cased.
 * A terminated driver needs a termination date (`required`), never before the hire date (`before_hire`).
 * With the room's `today` (todayIn), the dates of DRIVER_DATE_RANGES are held
 * to their plausible range; without it (the import, until it adopts the rule) they are not.
 */
export function parseDriverForm(input: FormData | Record<string, string>, today?: string): ParseResult {
  const parsed = parseForm(input, DRIVER_FORM_SCHEMA);
  const r = today === undefined ? parsed : withPlausibleDates(parsed, input, DRIVER_DATE_RANGES, today);
  const errors: Record<string, string> = r.ok ? {} : { ...r.fieldErrors };
  const v = r.ok ? r.value : null;
  if (v && typeof v.cdl_number === "string") v.cdl_number = v.cdl_number.toUpperCase();

  // The date rules need a known status and readable dates; each field's own error wins.
  const raw = (k: string) => {
    const x = input instanceof FormData ? input.get(k) : Object.hasOwn(input, k) ? input[k] : undefined;
    return typeof x === "string" ? x.trim() : "";
  };
  if (!errors.terminated_on) {
    const terminatedOn = raw("terminated_on");
    const hiredOn = raw("hired_on");
    if (terminationDateMissing(raw("status"), terminatedOn)) errors.terminated_on = "required";
    else if (terminatedOn !== "" && hiredOn !== "" && !errors.hired_on && terminatedOn < hiredOn) errors.terminated_on = "before_hire";
  }
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: v! };
}
