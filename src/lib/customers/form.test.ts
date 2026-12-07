import { normalizeMcNumber, parseCustomerForm } from "./form";
import { CUSTOMER_LIST } from "./list";

describe("normalizeMcNumber", () => {
  it("keeps the digits of an MC number written with or without its prefix", () => {
    expect(normalizeMcNumber("MC-123456")).toBe("123456");
    expect(normalizeMcNumber("mc 123456")).toBe("123456");
    expect(normalizeMcNumber("123456")).toBe("123456");
    expect(normalizeMcNumber("MC-0451230")).toBe("0451230");
  });

  it("refuses letters left over and more than 8 digits", () => {
    expect(normalizeMcNumber("MC12A")).toBeNull();
    expect(normalizeMcNumber("MC 123456789")).toBeNull();
    expect(normalizeMcNumber("MC")).toBeNull();
  });
});

describe("parseCustomerForm", () => {
  it("normalises a customer; empty terms are Net 30", () => {
    expect(parseCustomerForm({ name: " Northline Freight ", status: "active", mc_number: "MC-0451230", payment_terms_days: "", state: "oh", zip: "43125" })).toMatchObject({
      ok: true,
      value: { name: "Northline Freight", mc_number: "0451230", payment_terms_days: 30, state: "OH" },
    });
  });

  it("puts every error under its field", () => {
    expect(parseCustomerForm({ name: "X", status: "potential", payment_terms_days: "181", zip: "4312", billing_email: "ap@" })).toMatchObject({
      ok: false,
      fieldErrors: { status: "invalid", payment_terms_days: "out_of_range", zip: "invalid_zip", billing_email: "invalid_email" },
    });
  });

  it("refuses an MC or DOT number that is not 1 to 8 digits", () => {
    expect(parseCustomerForm({ name: "X", status: "active", mc_number: "MC12A", dot_number: "123456789" })).toMatchObject({
      ok: false,
      fieldErrors: { mc_number: "invalid", dot_number: "invalid" },
    });
  });

  it("stores a phone as +1XXXXXXXXXX and accepts USDOT before a DOT number", () => {
    expect(parseCustomerForm({ name: "X", status: "prospect", phone: "(614) 555-0188", dot_number: "USDOT 2213456", payment_terms_days: "0" })).toMatchObject({
      ok: true,
      value: { phone: "+16145550188", dot_number: "2213456", payment_terms_days: 0, mc_number: null },
    });
  });
});

describe("CUSTOMER_LIST", () => {
  it("tabs in order, All just before Archived", () => {
    expect(Object.keys(CUSTOMER_LIST.tabs)).toEqual(["active", "prospect", "inactive", "do_not_use", "all", "archived"]);
  });
});

describe("parseCustomerForm: credit and rating (0049)", () => {
  const ok = { name: "Northline Freight", status: "active" };
  it("defaults credit and factoring to not checked, limit and rating to none", () => {
    expect(parseCustomerForm(ok)).toMatchObject({ ok: true, value: { credit_status: "unknown", factoring_status: "unknown", credit_limit_cents: null, rating: null } });
  });
  it("reads the limit in dollars and the rating 1 to 5", () => {
    expect(parseCustomerForm({ ...ok, credit_status: "approved", factoring_status: "declined", credit_limit_cents: "$25,000.50", rating: "4" })).toMatchObject({
      ok: true,
      value: { credit_status: "approved", factoring_status: "declined", credit_limit_cents: 2500050, rating: 4 },
    });
  });
  it("refuses a bad limit, a rating out of range and an unknown state", () => {
    expect(parseCustomerForm({ ...ok, credit_status: "maybe", credit_limit_cents: "12.345", rating: "6" })).toMatchObject({
      ok: false,
      fieldErrors: { credit_status: "invalid", credit_limit_cents: "invalid_money", rating: "out_of_range" },
    });
    expect(parseCustomerForm({ ...ok, credit_limit_cents: "1000000001" })).toMatchObject({ ok: false, fieldErrors: { credit_limit_cents: "out_of_range" } });
  });
});
