// Database errors of the payroll writes (migration 0015) → stable codes, each
// with a sentence in src/lib/errors/messages.ts. The functions and triggers
// raise their code as the message (P0001); a refused right is 42501; a table
// check (23514) is a value the form should have caught; a unique index
// (23505) is a settlement or a load taken at the same moment. Anything else
// is not a payroll code (the caller logs it and answers save_failed). Pure.

export const PAYROLL_ERROR_CODES = [
  "not_found",
  "forbidden",
  "stale_record",
  "week_invalid",
  "no_pay_terms",
  "not_draft",
  "not_approved",
  "week_not_ended",
  "paid_date_invalid",
  "invalid_choice",
  "invalid_input",
  "note_required",
  "note_too_long",
  "cannot_void",
  "already_sent",
  "item_in_settlement",
  "item_archived",
  "settlement_conflict",
  // Migration 0024 (QA MON-2, MON-3).
  "escrow_refund_over_balance",
  "item_date_out_of_window",
] as const;

export type PayrollErrorCode = (typeof PAYROLL_ERROR_CODES)[number];

const RAISED: ReadonlySet<string> = new Set(PAYROLL_ERROR_CODES);

export function payrollErrorCode(err: { code?: string; message: string }): PayrollErrorCode | null {
  switch (err.code) {
    case "P0001":
      return RAISED.has(err.message) ? (err.message as PayrollErrorCode) : null;
    case "42501":
      return "forbidden";
    case "23514":
      return "invalid_input";
    case "23505":
      return "settlement_conflict";
    default:
      return null;
  }
}

/** A code whose shared sentence speaks of something else, shown as its payroll sentence. */
export function shownPayrollCode(code: PayrollErrorCode): string {
  return code === "paid_date_invalid" ? "settlement_paid_date_invalid" : code;
}

/** The form field each code belongs to, where it has one. */
export const PAYROLL_CODE_FIELD: Partial<Record<PayrollErrorCode, string>> = {
  paid_date_invalid: "paid_on",
  invalid_choice: "payment_method",
  note_required: "note",
  note_too_long: "note",
  escrow_refund_over_balance: "amount",
  item_date_out_of_window: "item_on",
};
