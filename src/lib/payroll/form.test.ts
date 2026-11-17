import { errorMessage } from "@/lib/errors/messages";
import { parsePayItem, parsePayment, parsePayTerms, parsePercent } from "./form";
import { itemDateWindow } from "./week";

describe("pay terms form", () => {
  it("per mile: the loaded rate in dollars per mile, the rest optional", () => {
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.62", empty_rate: "", detention_share_pct: "", escrow_weekly: "", escrow_target: "" })).toEqual({
      ok: true,
      value: { pay_method: "per_mile", loaded_rate_mills: 620, empty_rate_mills: null, pay_percent: null, percent_includes_fuel: false, detention_share_pct: 0, escrow_weekly_cents: 0, escrow_target_cents: null },
    });
  });

  it("percent: the percent with two decimals and the fuel flag; a posted loaded rate is ignored", () => {
    const r = parsePayTerms({ pay_method: "percent", pay_percent: "27.5", percent_includes_fuel: "on", loaded_rate: "0.70", empty_rate: "0.30", detention_share_pct: "50", escrow_weekly: "50", escrow_target: "2,500" });
    expect(r).toEqual({
      ok: true,
      value: { pay_method: "percent", loaded_rate_mills: null, empty_rate_mills: 300, pay_percent: 27.5, percent_includes_fuel: true, detention_share_pct: 50, escrow_weekly_cents: 5_000, escrow_target_cents: 250_000 },
    });
  });

  it("refuses a missing method or rate, bad money, a percent out of range and a zero target", () => {
    expect(parsePayTerms({ pay_method: "" })).toMatchObject({ fieldErrors: { pay_method: "required" } });
    expect(parsePayTerms({ pay_method: "hourly" })).toMatchObject({ fieldErrors: { pay_method: "invalid_choice" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "" })).toMatchObject({ fieldErrors: { loaded_rate: "required" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.6255" })).toMatchObject({ fieldErrors: { loaded_rate: "invalid_rate" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "10.01" })).toMatchObject({ fieldErrors: { loaded_rate: "out_of_range" } });
    expect(parsePayTerms({ pay_method: "percent", pay_percent: "0" })).toMatchObject({ fieldErrors: { pay_percent: "out_of_range" } });
    expect(parsePayTerms({ pay_method: "percent", pay_percent: "100.5" })).toMatchObject({ fieldErrors: { pay_percent: "invalid_percent" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.5", detention_share_pct: "12.345" })).toMatchObject({ fieldErrors: { detention_share_pct: "invalid_percent" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.5", escrow_target: "0" })).toMatchObject({ fieldErrors: { escrow_target: "out_of_range" } });
  });

  it("a rate per mile: up to three decimals of a dollar, kept in mills (owner decision 2026-11-17); more is refused with an example", () => {
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.625", empty_rate: "0.005" })).toMatchObject({ ok: true, value: { loaded_rate_mills: 625, empty_rate_mills: 5 } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "$0.64", empty_rate: "0.3" })).toMatchObject({ ok: true, value: { loaded_rate_mills: 640, empty_rate_mills: 300 } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "10.000" })).toMatchObject({ ok: true, value: { loaded_rate_mills: 10_000 } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "10.001" })).toMatchObject({ fieldErrors: { loaded_rate: "out_of_range" } });
    for (const bad of ["abc", "0.6255", "1e1"]) {
      expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: bad })).toMatchObject({ fieldErrors: { loaded_rate: "invalid_rate" } });
      expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.6", empty_rate: bad })).toMatchObject({ fieldErrors: { empty_rate: "invalid_rate" } });
    }
    expect(errorMessage("invalid_rate")).toBe("Enter a rate with up to three decimals, for example 0.625.");
  });

  it("per mile needs a loaded rate above zero; the empty rate may be zero (QA MON-7)", () => {
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.00" })).toMatchObject({ fieldErrors: { loaded_rate: "loaded_rate_zero" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0" })).toMatchObject({ fieldErrors: { loaded_rate: "loaded_rate_zero" } });
    expect(parsePayTerms({ pay_method: "per_mile", loaded_rate: "0.01", empty_rate: "0" })).toMatchObject({ ok: true, value: { loaded_rate_mills: 10, empty_rate_mills: 0 } });
    expect(errorMessage("loaded_rate_zero")).toBe("Enter a loaded rate above zero.");
  });

  it("escrow: the weekly amount up to the target, and a target only with a weekly amount (QA MON-7)", () => {
    const base = { pay_method: "per_mile", loaded_rate: "0.6" };
    expect(parsePayTerms({ ...base, escrow_weekly: "1,600", escrow_target: "1,500" })).toMatchObject({ fieldErrors: { escrow_weekly: "escrow_weekly_over_target" } });
    expect(parsePayTerms({ ...base, escrow_weekly: "", escrow_target: "1,500" })).toMatchObject({ fieldErrors: { escrow_weekly: "escrow_weekly_required" } });
    expect(parsePayTerms({ ...base, escrow_weekly: "0", escrow_target: "1,500" })).toMatchObject({ fieldErrors: { escrow_weekly: "escrow_weekly_required" } });
    expect(parsePayTerms({ ...base, escrow_weekly: "1,500", escrow_target: "1,500" })).toMatchObject({ ok: true, value: { escrow_weekly_cents: 150_000, escrow_target_cents: 150_000 } });
    expect(parsePayTerms({ ...base, escrow_weekly: "50", escrow_target: "" })).toMatchObject({ ok: true, value: { escrow_weekly_cents: 5_000, escrow_target_cents: null } });
    expect(errorMessage("escrow_weekly_over_target")).toBe("The weekly amount can't be more than the target.");
    expect(errorMessage("escrow_weekly_required")).toBe("Enter the weekly amount, or clear the target.");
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
    expect(r).toEqual({ ok: false, fieldErrors: { kind: "invalid_choice", item_on: "invalid_date", amount: "amount_not_positive", note: "too_long", load_id: "invalid" } });
    expect(errorMessage("amount_not_positive")).toBe("Enter an amount greater than zero.");
    expect(parsePayItem({ kind: "", item_on: "", amount: "" })).toMatchObject({ fieldErrors: { kind: "required", item_on: "required", amount: "required" } });
    expect(parsePayItem({ kind: "bonus", item_on: "2026-11-12", amount: "1,000,000.01" })).toMatchObject({ fieldErrors: { amount: "out_of_range" } });
    expect(parsePayItem({ kind: "bonus", item_on: "2026-11-12", amount: "-5" })).toMatchObject({ fieldErrors: { amount: "invalid_money" } });
  });
});

describe("one-off amount: the day's window (QA MON-3)", () => {
  it("a waiting amount: from a year before today to 31 days after the end of the current week", () => {
    expect(itemDateWindow({ today: "2026-11-17" })).toEqual({ from: "2025-11-17", to: "2026-12-24" });
    expect(itemDateWindow({ today: "2026-11-23" })).toEqual({ from: "2025-11-23", to: "2026-12-24" }); // Monday: still the week of Nov 17
    expect(itemDateWindow({ today: "2028-02-29" })).toMatchObject({ from: "2027-02-28" });
  });

  it("an amount on a draft: within a year before the settlement's week to 31 days after it", () => {
    expect(itemDateWindow({ weekStart: "2024-01-02" })).toEqual({ from: "2023-01-08", to: "2024-02-08" });
  });

  it("the form refuses a day outside the window with both ends in the sentence", () => {
    const w = itemDateWindow({ today: "2026-11-17" });
    for (const day of ["1900-01-01", "2025-11-16", "2026-12-25", "2031-01-01"]) {
      expect(parsePayItem({ kind: "bonus", item_on: day, amount: "5" }, w)).toMatchObject({ fieldErrors: { item_on: "date_window:2025-11-17:2026-12-24" } });
    }
    for (const day of ["2025-11-17", "2026-12-24"]) expect(parsePayItem({ kind: "bonus", item_on: day, amount: "5" }, w)).toMatchObject({ ok: true });
    expect(errorMessage("date_window:2025-11-17:2026-12-24")).toBe("Enter a date from Nov 17, 2025 to Dec 24, 2026.");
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
