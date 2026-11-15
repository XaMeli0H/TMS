// Database errors of the maintenance writes (migration 0013) → stable codes,
// each with a sentence in src/lib/errors/messages.ts. The functions and
// triggers raise their code as the message (P0001); a refused right is 42501;
// a table check (23514) is a value the form should have caught. Anything else
// is not a maintenance code (the caller logs it and answers save_failed). Pure.

export const MAINTENANCE_ERROR_CODES = [
  "not_found",
  "forbidden",
  "stale_record",
  "no_next_step",
  "scheduled_date_required",
  "completed_date_required",
  "completed_date_in_future",
  "completed_date_before_report",
  "cost_required",
  "invalid_input",
  "no_previous_step",
  "note_required",
  "note_too_long",
  "cannot_cancel",
  "repair_closed",
  "unit_archived",
  "reported_date_invalid",
  "scheduled_date_before_report",
] as const;

export type MaintenanceErrorCode = (typeof MAINTENANCE_ERROR_CODES)[number];

const RAISED: ReadonlySet<string> = new Set(MAINTENANCE_ERROR_CODES);

export function maintenanceErrorCode(err: { code?: string; message: string }): MaintenanceErrorCode | null {
  switch (err.code) {
    case "P0001":
      return RAISED.has(err.message) ? (err.message as MaintenanceErrorCode) : null;
    case "42501":
      return "forbidden";
    case "23514":
      return "invalid_input";
    default:
      return null;
  }
}

/** The form field each code belongs to, where it has one. */
export const MAINTENANCE_CODE_FIELD: Partial<Record<MaintenanceErrorCode, string>> = {
  scheduled_date_required: "scheduled_on",
  completed_date_required: "completed_on",
  completed_date_in_future: "completed_on",
  completed_date_before_report: "completed_on",
  note_required: "note",
  note_too_long: "note",
  reported_date_invalid: "reported_on",
  scheduled_date_before_report: "scheduled_on",
  unit_archived: "unit",
};
