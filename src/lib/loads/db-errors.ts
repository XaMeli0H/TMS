// Database errors of the load functions and guards (migration 0008, section 9)
// → stable codes. The functions raise their code as the message (P0001), with
// the form field in DETAIL where there is one; a few rules surface as
// constraint errors. Anything else is not a load code (the caller logs it and
// answers save_failed). Pure.

export type LoadErrorCode =
  | "stale_record"
  | "not_found"
  | "forbidden"
  | "load_cancelled"
  | "stop_locked"
  | "stops_invalid"
  | "charges_locked"
  | "crew_required"
  | "driver_inactive"
  | "asset_archived"
  | "note_required"
  | "no_next_step"
  | "no_previous_step"
  | "billing_started"
  | "not_cancellable"
  | "not_delivered"
  | "invalid_transition"
  | "invalid_money"
  | "time_in_future"
  | "time_before_previous"
  | "time_too_old"
  // Added by Task 3: a reference that is not live (ruling 3e), and a malformed payload.
  | "invalid_choice"
  | "invalid_input"
  // Phase 5: ready_to_bill without an accepted POD (no override); a manual move into or out of billed or paid.
  | "pod_required"
  | "invoice_required"
  // Company rules (2026-11-16): a driver, unit or place newly put on a load (assign-rules.ts), DETAIL the field.
  | "driver_not_active"
  | "driver_cdl_expired"
  | "driver_medical_card_expired"
  | "unit_inspection_expired"
  | "unit_registration_expired"
  | "place_banned"
  // Decision 11 (0027): a truck out of service or for sale, a trailer inactive or for sale.
  | "unit_out_of_service"
  | "unit_for_sale"
  | "unit_inactive"
  // Decision 12 (0027): an arrival faster than the leg allows, not confirmed.
  | "step_too_fast"
  // Load history (0031): an imported load is read-only but for its notes.
  | "imported_load_locked"
  // Home time (0051): at commit, the driver or co-driver is on home time on a trip day (DETAIL the period).
  | "driver_home_time";

const RAISED: ReadonlySet<string> = new Set<LoadErrorCode>([
  "stale_record", "not_found", "forbidden", "load_cancelled", "stop_locked", "stops_invalid", "charges_locked", "crew_required",
  "driver_inactive", "asset_archived", "note_required", "no_next_step", "no_previous_step", "billing_started", "not_cancellable",
  "not_delivered", "invalid_transition", "invalid_money", "time_in_future", "time_before_previous", "time_too_old", "invalid_choice", "invalid_input",
  "pod_required", "invoice_required",
  "driver_not_active", "driver_cdl_expired", "driver_medical_card_expired", "unit_inspection_expired", "unit_registration_expired", "place_banned",
  "unit_out_of_service", "unit_for_sale", "unit_inactive", "step_too_fast", "imported_load_locked",
  "driver_home_time",
]);

export function loadErrorCode(err: { code?: string; message: string }): LoadErrorCode | null {
  const m = err.message;
  switch (err.code) {
    case "P0001":
      return RAISED.has(m) ? (m as LoadErrorCode) : null;
    case "42501":
      return "forbidden";
    // A direct stop or charge write that met a function holding the load (guard's NOWAIT).
    case "55P03":
      return "stale_record";
    case "23514":
      if (m.includes('"loads_crew_required"')) return "crew_required";
      if (m.includes('"load_charges_amount_cents_check"') || m.includes('"load_charges_amount_cents_max"')) return "invalid_money";
      return null;
    case "22P02":
      return /type bigint/.test(m) ? "invalid_money" : null;
    case "23505":
      return m.includes('"load_stops_sequence_key"') ? "stops_invalid" : null;
    default:
      return null;
  }
}

/** Form keys a load error may name in DETAIL. */
const FIELD = /^(customer_id|driver_id|co_driver_id|truck_id|trailer_id|dispatcher_member_id|sales_rep_member_id|stops|stops\.\d{1,2}\.(stop_type|place_id))$/;

/** The form field a load error names (its DETAIL), or null. Stop keys use the index in the posted order. */
export function loadErrorField(err: { details?: string | null }): string | null {
  return typeof err.details === "string" && FIELD.test(err.details) ? err.details : null;
}

/**
 * A database error as the form state of one dialog (fix round 1, F3): a field
 * error only when the error names a field (DETAIL, mapped by `fieldOf` to the
 * posted name) that `dialogFields` contains; otherwise the form's error, so a
 * dialog without crew fields shows driver_inactive or asset_archived. An
 * error that is not a load code is "save_failed" (the caller logs it).
 */
export function loadFailure(
  error: { code?: string; message: string; details?: string | null },
  values: Record<string, string>,
  dialogFields: readonly string[],
  fieldOf: (field: string) => string | null = (f) => f,
): { error?: string; fieldErrors?: Record<string, string>; values: Record<string, string> } {
  const code = loadErrorCode(error);
  if (code === null) return { error: "save_failed", values };
  const field = loadErrorField(error);
  const name = field === null ? null : fieldOf(field);
  return name !== null && dialogFields.includes(name) ? { fieldErrors: { [name]: code }, values } : { error: code, values };
}
