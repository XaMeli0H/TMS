import { describe, expect, it } from "vitest";
import { customerRisk } from "./risk";

const base = { status: "active", credit_status: "approved", factoring_status: "approved", rating: 4, credit_limit_cents: null } as const;

describe("customerRisk", () => {
  it("is empty for a broker in good standing", () => {
    expect(customerRisk(base, 0)).toEqual([]);
  });
  it("names do not use", () => {
    expect(customerRisk({ ...base, status: "do_not_use" }, null)).toEqual(["Marked do not use"]);
  });
  it("names a declined credit check", () => {
    expect(customerRisk({ ...base, credit_status: "declined" }, null)).toEqual(["Credit declined"]);
  });
  it("names a declined factoring approval", () => {
    expect(customerRisk({ ...base, factoring_status: "declined" }, null)).toEqual(["Factoring declined"]);
  });
  it("names a rating of 1 only", () => {
    expect(customerRisk({ ...base, rating: 1 }, null)).toEqual(["Rated 1 of 5"]);
    expect(customerRisk({ ...base, rating: 2 }, null)).toEqual([]);
    expect(customerRisk({ ...base, rating: 3 }, null)).toEqual([]);
    expect(customerRisk({ ...base, rating: null }, null)).toEqual([]);
  });
  it("names an open amount over the credit limit", () => {
    expect(customerRisk({ ...base, credit_limit_cents: 100000 }, 100001)).toEqual(["Open $1,000.01 is over the $1,000.00 limit"]);
    expect(customerRisk({ ...base, credit_limit_cents: 100000 }, 100000)).toEqual([]);
  });
  it("has no limit line without a limit or without the open amount", () => {
    expect(customerRisk({ ...base, credit_limit_cents: null }, 999999999)).toEqual([]);
    expect(customerRisk({ ...base, credit_limit_cents: 100000 }, null)).toEqual([]);
  });
  it("lists every reason in a fixed order", () => {
    expect(customerRisk({ status: "do_not_use", credit_status: "declined", factoring_status: "declined", rating: 1, credit_limit_cents: 0 }, 1)).toEqual([
      "Marked do not use",
      "Credit declined",
      "Factoring declined",
      "Rated 1 of 5",
      "Open $0.01 is over the $0.00 limit",
    ]);
  });
});
