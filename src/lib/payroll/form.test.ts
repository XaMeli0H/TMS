import { parsePayItem, parsePayment, parsePayTerms, parsePercent } from "./form";

describe("pay terms form", () => {
  it("per mile: the loaded rate in dollars per mile, the rest optional", () => {
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.62", empty_rate: "", detention_share_pct: "", escrow_weekly: "", escrow_target: "" })).toEqual({
      ok: true,
      value: { pay_method: "per_mile", loaded_rate_cents: 62, empty_rate_cents: null, pay_percent: null, percent_includes_fuel: false, detention_share_pct: 0, escrow_weekly_cents: 0, escrow_target_cents: null },
    });
  });

  it("percent: the percent with two decimals and the fuel flag; a posted loaded rate is ignored", () => {
    const r = parsePayTerms({ pay_method: "percent", pay_percent: "27.5", percent_includes_fuel: "on", loaded_rate: "0.70", empty_rate: "0.30", detention_share_pct: "50", escrow_weekly: "50", escrow_target: "2,500" });
    expect(r).toEqual({
      ok: true,
      value: { pay_method: "percent", loaded_rate_cents: null, empty_rate_cents: 30, pay_percent: 27.5, percent_includes_fuel: true, detention_share_pct: 50, escrow_weekly_cents: 5_000, escrow_target_cents: 250_000 },
    });
  });

  it("refuses a missing method or rate, bad money, a percent out of range and a zero target", () => {
    expect(parsePayTerms({ pay_method: "" })).toMatchObject({ fieldErrors: { pay_method: "required" } });
    expect(parsePayTerms({ pay_method: "hourly" })).toMatchObject({ fieldErrors: { pay_method: "invalid_choice" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "" })).toMatchObject({ fieldErrors: { loaded_rate: "required" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.625" })).toMatchObject({ fieldErrors: { loaded_rate: "invalid_money" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "10.01" })).toMatchObject({ fieldErrors: { loaded_rate: "out_of_range" } });
    expect(parsePayTerms({ pay_method: "percent", pay_percent: "0" })).toMatchObject({ fieldErrors: { pay_percent: "out_of_range" } });
    expect(parsePayTerms({ pay_method: "percent", pay_percent: "100.5" })).toMatchObject({ fieldErrors: { pay_percent: "invalid_percent" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.5", detention_share_pct: "12.345" })).toMatchObject({ fieldErrors: { detention_share_pct: "invalid_percent" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.5", escrow_target: "0" })).toMatchObject({ fieldErrors: { escrow_target: "out_of_range" } });
  });

  it("reads a percent with up to two decimals, a % sign allowed", () => {
    expect(parsePercent("27.5")).toBe(27.5);
    expect(parsePercent("27.50 %")).toBe(27.5);
    expect(parsePercent("100")).toBe(100);
    expect(parsePercent("0")).toBe(0);
    for (const bad of ["", "-1", "1.234", "abc", "101", "1e2"]) expect(parsePercent(bad)).toBeNull();
  });
});

describe("one-off amount form", () => {
  it("a kind, a day, a positive amount, an optional note and load", () => {
    expect(parsePayItem({ kind: "advance", item_on: "2026-11-12", amount: "200", note: " Fuel advance ", load_id: "" })).toEqual({
      ok: true,
      value: { kind: "advance", item_on: "2026-11-12", amount_cents: 20_000, note: "Fuel advance", load_id: null },
    });
    expect(parsePayItem({ kind: "reimbursement", item_on: "2026-11-12", amount: "85.00", load_id: "AAAAAAAA-0000-4000-8000-000000000001" })).toMatchObject({ value: { load_id: "aaaaaaaa-0000-4000-8000-000000000001" } });
  });

  it("refuses a missing or unknown kind, a bad day, a zero or too large amount, a long note, a bad load", () => {
    const r = parsePayItem({ kind: "tip", item_on: "2026-02-30", amount: "0", note: "n".repeat(201), load_id: "x" });
    expect(r).toEqual({ ok: false, fieldErrors: { kind: "invalid_choice", item_on: "invalid_date", amount: "out_of_range", note: "too_long", load_id: "invalid" } });
    expect(parsePayItem({ kind: "", item_on: "", amount: "" })).toMatchObject({ fieldErrors: { kind: "required", item_on: "required", amount: "required" } });
    expect(parsePayItem({ kind: "bonus", item_on: "2026-11-12", amount: "1,000,000.01" })).toMatchObject({ fieldErrors: { amount: "out_of_range" } });
    expect(parsePayItem({ kind: "bonus", item_on: "2026-11-12", amount: "-5" })).toMatchObject({ fieldErrors: { amount: "invalid_money" } });
  });
});

describe("payment form", () => {
  it("a day, a method of the list, an optional reference", () => {
    expect(parsePayment({ paid_on: "2026-11-20", payment_method: "check", payment_reference: "4411" })).toEqual({ ok: true, value: { paid_on: "2026-11-20", method: "check", reference: "4411" } });
    expect(parsePayment({ paid_on: "2026-11-20", payment_method: "ach", payment_reference: "" })).toMatchObject({ value: { reference: null } });
    expect(parsePayment({ paid_on: "", payment_method: "wire", payment_reference: "r".repeat(101) })).toEqual({
      ok: false,
      fieldErrors: { paid_on: "required", payment_method: "invalid_choice", payment_reference: "too_long" },
    });
  });
});
