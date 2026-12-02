import { describe, expect, it } from "vitest";
import { factorFeeCents, factorProblem, unfactorProblem, parseFactorIds } from "./factor";
import { factorCsv } from "./factor-csv";

const inv = { status: "issued" as const, issued_on: "2026-12-01", total_cents: 100_000, factored_on: null };
const f = { on: "2026-12-02", name: "Harbor Factoring", fee_cents: 3_000, advance_cents: 97_000 };
const TODAY = "2026-12-02";

describe("factorFeeCents", () => {
  it("rounds to the cent", () => {
    expect(factorFeeCents(123_456, 3)).toBe(3_704);
    expect(factorFeeCents(100_000, 2.75)).toBe(2_750);
    expect(factorFeeCents(100_000, 0)).toBe(0);
    expect(factorFeeCents(100_000, 100)).toBe(100_000);
  });
});

describe("factorProblem: invoice_factor's refusals in order", () => {
  it.each([
    [{ ...inv, status: "paid" as const }, f, "invoice_not_issued"],
    [{ ...inv, factored_on: "2026-12-01" }, f, "invoice_factored"],
    [inv, { ...f, on: "2026-12-03" }, "factored_date_invalid"],
    [inv, { ...f, on: "2026-11-30" }, "factored_date_invalid"],
    [inv, { ...f, name: " " }, "invalid_input"],
    [inv, { ...f, name: "x".repeat(101) }, "invalid_input"],
    [inv, { ...f, fee_cents: -1 }, "factor_amounts_invalid"],
    [inv, { ...f, fee_cents: 100_001, advance_cents: 0 }, "factor_amounts_invalid"],
    [inv, { ...f, advance_cents: 97_001 }, "factor_amounts_invalid"],
    [inv, f, null],
  ])("%#", (i, x, want) => expect(factorProblem(i, x, TODAY)).toBe(want));
  it("unfactor: issued, factored, with a reason", () => {
    const on = { status: "issued" as const, factored_on: "2026-12-01" };
    expect(unfactorProblem({ ...on, status: "paid" }, "x")).toBe("invoice_not_issued");
    expect(unfactorProblem({ ...on, factored_on: null }, "x")).toBe("not_factored");
    expect(unfactorProblem(on, "  ")).toBe("reason_required");
    expect(unfactorProblem(on, "x".repeat(501))).toBe("reason_too_long");
    expect(unfactorProblem(on, "Sent back")).toBeNull();
  });
});

describe("the factoring file", () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  it("takes 1 to 100 distinct ids, nothing else", () => {
    expect(parseFactorIds(null)).toBeNull();
    expect(parseFactorIds("")).toBeNull();
    expect(parseFactorIds("nope")).toBeNull();
    expect(parseFactorIds([id(1), id(1), id(2)].join(","))).toEqual([id(1), id(2)]);
    const many = (n: number) => Array.from({ length: n }, (_, i) => id(i)).join(",");
    expect(parseFactorIds(many(100))).toHaveLength(100);
    expect(parseFactorIds(many(101))).toBeNull();
  });
  it("has the columns, plain decimals, blanks without a mark and the formula guard", () => {
    const row = {
      invoice_number: "INV-1", issued_on: "2026-12-01", due_on: "2026-12-31", customer_name: "=cmd()", customer_mc_number: "451230", load_number: "2612-1", customer_ref: null,
      total_cents: 125_000, factor_fee_cents: 3_750, factor_advance_cents: 121_250, factored_on: "2026-12-02",
    };
    const lines = factorCsv([row, { ...row, customer_name: "TQL", factored_on: null, factor_fee_cents: null, factor_advance_cents: null }]).replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("invoice_number,invoice_date,due_date,customer,mc_number,load_number,reference,amount,fee,advance");
    expect(lines[1]).toContain("'=cmd()");
    expect(lines[1]).toContain("1250.00,37.50,1212.50");
    expect(lines[2]).toBe("INV-1,2026-12-01,2026-12-31,TQL,451230,2612-1,,1250.00,,");
  });
});
