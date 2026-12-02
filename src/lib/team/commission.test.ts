import { describe, expect, it } from "vitest";
import { currentCommission, parseCommission } from "./commission";

const form = (percent: string, valid_from: string) => {
  const f = new FormData();
  f.set("percent", percent);
  f.set("valid_from", valid_from);
  return f;
};

describe("parseCommission", () => {
  it("a percent of at most two decimals and a date", () => {
    expect(parseCommission(form("2.5", "2026-12-01"))).toEqual({ ok: true, value: { percent: 2.5, valid_from: "2026-12-01" } });
  });
  it("names the field that is wrong", () => {
    expect(parseCommission(form("101", "2026-02-30"))).toEqual({ ok: false, fieldErrors: { percent: "percent_invalid", valid_from: "invalid_date" } });
    expect(parseCommission(form("", ""))).toEqual({ ok: false, fieldErrors: { percent: "required", valid_from: "required" } });
    expect(parseCommission(form("1", "1999-12-31"))).toMatchObject({ ok: false, fieldErrors: { valid_from: "invalid_date" } });
  });
});

it("the terms in force today are the latest that have begun", () => {
  const t = [{ percent: 2, valid_from: "2026-01-01" }, { percent: 4, valid_from: "2027-01-01" }, { percent: 3, valid_from: "2026-06-01" }];
  expect(currentCommission(t, "2026-12-02")?.percent).toBe(3);
  expect(currentCommission(t, "2025-12-02")).toBeNull();
});
