import { createInvoiceProblem, invoiceOffers, markPaidProblem, voidProblem } from "./rules";

const ready = { status: "delivered" as const, billing_status: "ready_to_bill" as const, has_live_invoice: false, delivered_on: "2026-11-12", charge_count: 2, total_cents: 125_000, papers_missing: [] as ("rate_confirmation" | "bol" | "pod")[] };
const TODAY = "2026-11-15";

describe("createInvoiceProblem (invoice_create's refusals, in order)", () => {
  it("a delivered load ready to bill, with charges, dated from delivery through today", () => {
    expect(createInvoiceProblem(ready, TODAY, TODAY)).toBeNull();
    expect(createInvoiceProblem(ready, "2026-11-12", TODAY)).toBeNull();
  });
  it("each refusal, and the order between them", () => {
    expect(createInvoiceProblem({ ...ready, status: "at_receiver", billing_status: "not_ready" }, TODAY, TODAY)).toBe("not_delivered");
    expect(createInvoiceProblem({ ...ready, billing_status: "missing_paperwork" }, TODAY, TODAY)).toBe("not_ready_to_bill");
    expect(createInvoiceProblem({ ...ready, billing_status: "billed", has_live_invoice: true }, TODAY, TODAY)).toBe("not_ready_to_bill");
    expect(createInvoiceProblem({ ...ready, has_live_invoice: true }, "2030-01-01", TODAY)).toBe("invoice_exists");
    expect(createInvoiceProblem(ready, "2026-11-16", TODAY)).toBe("issue_date_invalid");
    expect(createInvoiceProblem(ready, "2026-11-11", TODAY)).toBe("issue_date_invalid");
    expect(createInvoiceProblem(ready, "2026-02-30", TODAY)).toBe("issue_date_invalid");
    expect(createInvoiceProblem({ ...ready, charge_count: 0, total_cents: 0 }, "2026-11-16", TODAY)).toBe("issue_date_invalid");
    expect(createInvoiceProblem({ ...ready, charge_count: 0, total_cents: 0 }, TODAY, TODAY)).toBe("no_charges");
    expect(createInvoiceProblem({ ...ready, charge_count: 1, total_cents: 0 }, TODAY, TODAY)).toBe("no_charges");
    // Company rules (2026-11-16): then the first paper missing, after every other refusal.
    expect(createInvoiceProblem({ ...ready, charge_count: 0, total_cents: 0, papers_missing: ["rate_confirmation"] }, TODAY, TODAY)).toBe("no_charges");
    expect(createInvoiceProblem({ ...ready, papers_missing: ["rate_confirmation", "bol", "pod"] }, TODAY, TODAY)).toBe("rate_confirmation_missing");
    expect(createInvoiceProblem({ ...ready, papers_missing: ["bol", "pod"] }, TODAY, TODAY)).toBe("bol_missing");
    expect(createInvoiceProblem({ ...ready, papers_missing: ["pod"] }, TODAY, TODAY)).toBe("pod_missing");
  });
});

describe("markPaidProblem (invoice_mark_paid's refusals, in order)", () => {
  const inv = { status: "issued" as const, issued_on: "2026-11-01", total_cents: 125_000 };
  const pay = { paid_on: TODAY, amount_cents: 125_000, method: "ach", reference: "TRACE 0042" };
  it("the whole total, dated from the invoice date through today, by a listed method", () => {
    expect(markPaidProblem(inv, pay, TODAY)).toBeNull();
    expect(markPaidProblem(inv, { ...pay, paid_on: "2026-11-01", reference: null }, TODAY)).toBeNull();
  });
  it("each refusal", () => {
    expect(markPaidProblem({ ...inv, status: "paid" }, pay, TODAY)).toBe("invoice_not_issued");
    expect(markPaidProblem({ ...inv, status: "void" }, pay, TODAY)).toBe("invoice_not_issued");
    expect(markPaidProblem(inv, { ...pay, paid_on: "2026-11-16" }, TODAY)).toBe("paid_date_invalid");
    expect(markPaidProblem(inv, { ...pay, paid_on: "2026-10-31" }, TODAY)).toBe("paid_date_invalid");
    expect(markPaidProblem(inv, { ...pay, paid_on: "" }, TODAY)).toBe("paid_date_invalid");
    expect(markPaidProblem(inv, { ...pay, amount_cents: 124_999 }, TODAY)).toBe("amount_mismatch");
    expect(markPaidProblem(inv, { ...pay, amount_cents: null }, TODAY)).toBe("amount_mismatch");
    expect(markPaidProblem(inv, { ...pay, method: "cash" }, TODAY)).toBe("invalid_choice");
    expect(markPaidProblem(inv, { ...pay, reference: "x".repeat(101) }, TODAY)).toBe("invalid_input");
  });
});

describe("voidProblem and the offers", () => {
  it("only an issued invoice, with a reason of 1..500 characters", () => {
    expect(voidProblem({ status: "issued" }, "Wrong rate")).toBeNull();
    expect(voidProblem({ status: "paid" }, "Wrong rate")).toBe("invoice_not_issued");
    expect(voidProblem({ status: "void" }, "Again")).toBe("invoice_not_issued");
    expect(voidProblem({ status: "issued" }, "  ")).toBe("reason_required");
    expect(voidProblem({ status: "issued" }, null)).toBe("reason_required");
    expect(voidProblem({ status: "issued" }, "x".repeat(501))).toBe("reason_too_long");
  });
  it("Mark paid and Void only on an issued invoice and only with accounting edit", () => {
    expect(invoiceOffers({ status: "issued" }, true)).toEqual({ markPaid: true, void: true, factor: true, unfactor: false });
    // Factored: no Void until the mark is removed; payment still goes through.
    expect(invoiceOffers({ status: "issued", factored_on: "2026-12-01" }, true)).toEqual({ markPaid: true, void: false, factor: false, unfactor: true });
    expect(invoiceOffers({ status: "issued" }, false)).toEqual({ markPaid: false, void: false, factor: false, unfactor: false });
    expect(invoiceOffers({ status: "paid" }, true)).toEqual({ markPaid: false, void: false, factor: false, unfactor: false });
    expect(invoiceOffers({ status: "void" }, true)).toEqual({ markPaid: false, void: false, factor: false, unfactor: false });
  });
});

describe("a cancelled load's TONU invoice", () => {
  const tonu = { status: "cancelled" as const, billing_status: "not_ready" as const, has_live_invoice: false, delivered_on: null, cancelled_on: "2026-11-10", imported: false, charge_count: 1, total_cents: 15_000, papers_missing: [] as never[] };
  it("is billable from the day of the cancellation", () => {
    expect(createInvoiceProblem(tonu, "2026-11-10", "2026-11-12")).toBeNull();
    expect(createInvoiceProblem(tonu, "2026-11-09", "2026-11-12")).toBe("issue_date_invalid");
  });
  it("not when imported, already billed, or without a TONU line", () => {
    expect(createInvoiceProblem({ ...tonu, imported: true }, "2026-11-10", "2026-11-12")).toBe("not_delivered");
    expect(createInvoiceProblem({ ...tonu, billing_status: "billed" }, "2026-11-10", "2026-11-12")).toBe("not_ready_to_bill");
    expect(createInvoiceProblem({ ...tonu, charge_count: 0, total_cents: 0 }, "2026-11-10", "2026-11-12")).toBe("no_charges");
  });
});

describe("a factored invoice", () => {
  it("is not voided while the mark stands", () => {
    expect(voidProblem({ status: "issued", factored_on: "2026-11-10" }, "Wrong")).toBe("invoice_factored");
    expect(voidProblem({ status: "paid", factored_on: "2026-11-10" }, "Wrong")).toBe("invoice_not_issued");
  });
});
