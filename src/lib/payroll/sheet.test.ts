import type { SettlementLine } from "@/types/database";
import { payrollErrorCode, shownPayrollCode } from "./db-errors";
import { groupLines, lineDetail, lineFormula, lineTitle, signedCents } from "./sheet";

const line = (x: Partial<SettlementLine>): SettlementLine => ({
  id: "l",
  organization_id: "o",
  settlement_id: "s",
  sequence: 1,
  kind: "load_pay",
  load_id: null,
  pay_item_id: null,
  load_number: null,
  route: null,
  delivered_on: null,
  description: null,
  quantity: null,
  rate_mills: null,
  pay_percent: null,
  base_cents: null,
  amount_cents: 0,
  is_live: true,
  ...x,
});

describe("the settlement sheet", () => {
  it("groups the lines: loads, escrow, one-off amounts", () => {
    const g = groupLines([line({ kind: "load_pay" }), line({ kind: "escrow" }), line({ kind: "detention" }), line({ kind: "bonus" }), line({ kind: "escrow_refund" })]);
    expect([g.loads.map((l) => l.kind), g.escrow.map((l) => l.kind), g.items.map((l) => l.kind)]).toEqual([["load_pay", "detention"], ["escrow"], ["bonus", "escrow_refund"]]);
  });

  it("states each formula in words", () => {
    expect(lineFormula(line({ kind: "load_pay", quantity: 412.3, rate_mills: 620 }))).toBe("412.3 mi × $0.62/mi");
    expect(lineFormula(line({ kind: "load_pay", quantity: 412.3, rate_mills: 625 }))).toBe("412.3 mi × $0.625/mi"); // the rate as stored
    expect(lineFormula(line({ kind: "load_pay", quantity: null, rate_mills: 620 }))).toBe("No miles × $0.62/mi");
    expect(lineFormula(line({ kind: "load_pay", pay_percent: 27.5, base_cents: 260_000 }))).toBe("27.5% of $2,600.00");
    expect(lineFormula(line({ kind: "empty_miles", quantity: 48, rate_mills: 300 }))).toBe("48 mi × $0.30/mi");
    expect(lineFormula(line({ kind: "detention", pay_percent: 50, base_cents: 22_500 }))).toBe("50% of $225.00 detention");
    expect(lineFormula(line({ kind: "escrow", base_cents: 120_000 }))).toBe("Balance before $1,200.00");
    expect(lineFormula(line({ kind: "advance", description: "Fuel advance" }))).toBe("Fuel advance");
    expect(lineFormula(line({ kind: "bonus" }))).toBe("");
  });

  it("names a line with its load and signs deductions", () => {
    expect(lineTitle(line({ kind: "load_pay", load_number: "2611-00010" }))).toBe("Load pay · 2611-00010");
    expect(lineTitle(line({ kind: "fine" }))).toBe("Fine");
    expect(signedCents(-15_000)).toBe("−$150.00");
    expect(signedCents(15_000)).toBe("$150.00");
  });
});

describe("payroll database codes", () => {
  it("maps raised codes, rights, checks and unique indexes; anything else is unknown", () => {
    expect(payrollErrorCode({ code: "P0001", message: "week_not_ended" })).toBe("week_not_ended");
    expect(payrollErrorCode({ code: "P0001", message: "something_else" })).toBeNull();
    expect(payrollErrorCode({ code: "42501", message: "x" })).toBe("forbidden");
    expect(payrollErrorCode({ code: "23514", message: "x" })).toBe("invalid_input");
    expect(payrollErrorCode({ code: "23505", message: "x" })).toBe("settlement_conflict");
    expect(payrollErrorCode({ code: "08006", message: "x" })).toBeNull();
    expect(shownPayrollCode("paid_date_invalid")).toBe("settlement_paid_date_invalid");
    expect(shownPayrollCode("not_draft")).toBe("not_draft");
  });
});

describe("lineDetail (QA MON-3: a one-off amount shows its day)", () => {
  it("a load's route and delivery day; an amount's own day; nothing for escrow", () => {
    expect(lineDetail({ route: "Peoria, IL → Omaha, NE", delivered_on: "2026-11-12", item_on: null })).toBe("Peoria, IL → Omaha, NE · Nov 12, 2026");
    expect(lineDetail({ route: null, delivered_on: null, item_on: "2026-11-09" })).toBe("Nov 9, 2026");
    expect(lineDetail({ route: null, delivered_on: null, item_on: null })).toBe("");
    expect(lineDetail({ route: null, delivered_on: null })).toBe("");
  });

  it("a negative amount and balance use the minus sign, as everywhere (QA MON-2)", () => {
    expect(signedCents(-5000)).toBe("−$50.00");
    expect(lineFormula({ kind: "escrow", quantity: null, rate_mills: null, pay_percent: null, base_cents: -5000, description: null })).toBe("Balance before −$50.00");
  });
});

describe("payroll codes of migration 0024", () => {
  it("land on their fields", () => {
    expect(payrollErrorCode({ code: "P0001", message: "escrow_refund_over_balance" })).toBe("escrow_refund_over_balance");
    expect(payrollErrorCode({ code: "P0001", message: "item_date_out_of_window" })).toBe("item_date_out_of_window");
    expect(shownPayrollCode("escrow_refund_over_balance")).toBe("escrow_refund_over_balance");
  });
});
