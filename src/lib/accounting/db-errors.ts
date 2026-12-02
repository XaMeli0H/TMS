// Database errors of the invoice functions (migration 0010) and of the
// accounting settings' direct writes → stable codes, each with a sentence in
// src/lib/errors/messages.ts. The functions raise their code as the message
// (P0001), with the form field in DETAIL where there is one. Anything else is
// not an accounting code (the caller logs it and answers save_failed). Pure.

export const ACCOUNTING_ERROR_CODES = [
  "not_found",
  "forbidden",
  "stale_record",
  "not_delivered",
  "not_ready_to_bill",
  "invoice_exists",
  "no_charges",
  "issue_date_invalid",
  "invoice_not_issued",
  "paid_date_invalid",
  "amount_mismatch",
  "invalid_choice",
  "invalid_input",
  "reason_required",
  "reason_too_long",
  // The Factored mark (0047).
  "invoice_factored",
  "not_factored",
  "factored_date_invalid",
  "factor_amounts_invalid",
  "invalid_transition",
  // Company rules (2026-11-16): the first paper invoice_create still needs (invoice_papers_missing).
  "rate_confirmation_missing",
  "bol_missing",
  "pod_missing",
] as const;

export type AccountingErrorCode = (typeof ACCOUNTING_ERROR_CODES)[number];

const RAISED: ReadonlySet<string> = new Set(ACCOUNTING_ERROR_CODES);

/** Unique keys whose violation means a live invoice is already there (a race the function's own check lost). */
const LIVE_KEYS = ["invoices_one_live_key", "invoices_number_key", "invoices_load_sequence_key"];

export function accountingErrorCode(err: { code?: string; message: string }): AccountingErrorCode | null {
  switch (err.code) {
    case "P0001":
      return RAISED.has(err.message) ? (err.message as AccountingErrorCode) : null;
    case "42501":
      return "forbidden";
    case "23505":
      return LIVE_KEYS.some((k) => err.message.includes(`"${k}"`)) ? "invoice_exists" : null;
    default:
      return null;
  }
}

/** Form fields an accounting error may name in DETAIL. */
const FIELDS = new Set(["payment_method", "payment_reference", "factor_name"]);

/** The form field an accounting error names (its DETAIL), or null. */
export function accountingErrorField(err: { details?: string | null }): string | null {
  return typeof err.details === "string" && FIELDS.has(err.details) ? err.details : null;
}
