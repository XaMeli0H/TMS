// Database errors of the expense writes (migration 0016) → stable codes, each
// with a sentence in src/lib/errors/messages.ts. The guard trigger raises its
// code as the message (P0001); a refused right is 42501; a table check
// (23514) is a value the form should have caught; a foreign key (23503) is a
// truck, driver or load not of this room. Anything else is not an expense
// code (the caller logs it and answers save_failed). Pure.

export const EXPENSE_ERROR_CODES = ["date_in_future", "expense_date_too_old", "expense_archived", "forbidden", "invalid_input", "not_found"] as const;
export type ExpenseErrorCode = (typeof EXPENSE_ERROR_CODES)[number];

const RAISED: ReadonlySet<string> = new Set(["date_in_future", "expense_date_too_old", "expense_archived"]);

export function expenseErrorCode(err: { code?: string; message: string }): ExpenseErrorCode | null {
  switch (err.code) {
    case "P0001":
      return RAISED.has(err.message) ? (err.message as ExpenseErrorCode) : null;
    case "42501":
      return "forbidden";
    case "23514":
      return "invalid_input";
    case "23503":
      return "not_found";
    default:
      return null;
  }
}

/** The form field each code belongs to, where it has one. */
export const EXPENSE_CODE_FIELD: Partial<Record<ExpenseErrorCode, string>> = { date_in_future: "occurred_on", expense_date_too_old: "occurred_on" };
