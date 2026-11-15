import { accountingErrorCode, accountingErrorField } from "./db-errors";

describe("accounting database errors", () => {
  it("raised codes pass; unknown messages do not", () => {
    for (const c of ["not_ready_to_bill", "invoice_exists", "no_charges", "issue_date_invalid", "invoice_not_issued", "paid_date_invalid", "amount_mismatch", "reason_required", "reason_too_long", "stale_record"]) {
      expect(accountingErrorCode({ code: "P0001", message: c })).toBe(c);
    }
    expect(accountingErrorCode({ code: "P0001", message: "something else" })).toBeNull();
    expect(accountingErrorCode({ code: "42501", message: "permission denied for table invoices" })).toBe("forbidden");
  });
  it("a lost race on the live-invoice keys is invoice_exists; another unique key is not ours", () => {
    expect(accountingErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "invoices_one_live_key"' })).toBe("invoice_exists");
    expect(accountingErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "accounting_settings_organization_key"' })).toBeNull();
    expect(accountingErrorCode({ code: "23514", message: "check" })).toBeNull();
  });
  it("names only the payment form's fields", () => {
    expect(accountingErrorField({ details: "payment_method" })).toBe("payment_method");
    expect(accountingErrorField({ details: "payment_reference" })).toBe("payment_reference");
    expect(accountingErrorField({ details: "load_id" })).toBeNull();
    expect(accountingErrorField({})).toBeNull();
  });
});
