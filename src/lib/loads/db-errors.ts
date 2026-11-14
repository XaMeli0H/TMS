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
  // Added by Task 3: a reference that is not live (ruling 3e), and a malformed payload.
  | "invalid_choice"
  | "invalid_input";

const RAISED: ReadonlySet<string> = new Set<LoadErrorCode>([
  "stale_record", "not_found", "forbidden", "load_cancelled", "stop_locked", "stops_invalid", "charges_locked", "crew_required",
  "driver_inactive", "asset_archived", "note_required", "no_next_step", "no_previous_step", "billing_started", "not_cancellable",
  "not_delivered", "invalid_transition", "invalid_money", "time_in_future", "time_before_previous", "invalid_choice", "invalid_input",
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
const FIELD = /^(driver_id|truck_id|trailer_id|dispatcher_member_id|sales_rep_member_id|stops|stops\.\d{1,2}\.(stop_type|place_id))$/;

/** The form field a load error names (its DETAIL), or null. Stop keys use the index in the posted order. */
export function loadErrorField(err: { details?: string | null }): string | null {
  return typeof err.details === "string" && FIELD.test(err.details) ? err.details : null;
}
