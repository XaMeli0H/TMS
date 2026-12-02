import { errorMessage } from "@/lib/errors/messages";
import { parseAccountingSettings } from "./settings";

const form = (v: Record<string, string>) => {
  const f = new FormData();
  for (const [k, x] of Object.entries(v)) f.set(k, x);
  return f;
};

describe("accounting settings form", () => {
  it("trims, normalises line ends, empties to null", () => {
    expect(parseAccountingSettings(form({ carrier_details: " Demo Carrier LLC\r\nMC 123456 \r\n", remit_to: "  ", invoice_footer: "", default_payment_terms_days: " 30 " }))).toEqual({
      ok: true,
      value: { carrier_details: "Demo Carrier LLC\nMC 123456", remit_to: null, invoice_footer: null, default_payment_terms_days: 30, factor_name: null, factor_fee_percent: null },
    });
  });
  it("bounds the lengths and the terms", () => {
    const r = parseAccountingSettings(form({ carrier_details: "x".repeat(501), remit_to: "x".repeat(501), invoice_footer: "x".repeat(2001), default_payment_terms_days: "181" }));
    expect(r).toEqual({ ok: false, fieldErrors: { carrier_details: "too_long", remit_to: "too_long", invoice_footer: "too_long", default_payment_terms_days: "terms_days_out_of_range" } });
    expect(parseAccountingSettings(form({ default_payment_terms_days: "" }))).toEqual({ ok: false, fieldErrors: { default_payment_terms_days: "required" } });
    // QA MON-6: what is not a whole number of days says so, with an example.
    for (const bad of ["-1", "7.5", "abc", "1e1"]) expect(parseAccountingSettings(form({ default_payment_terms_days: bad }))).toEqual({ ok: false, fieldErrors: { default_payment_terms_days: "terms_days_invalid" } });
    expect(errorMessage("terms_days_invalid")).toBe("Enter a whole number of days, for example 30.");
    expect(parseAccountingSettings(form({ default_payment_terms_days: "0030" }))).toMatchObject({ ok: true, value: { default_payment_terms_days: 30 } });
    expect(parseAccountingSettings(form({ default_payment_terms_days: "0" }))).toMatchObject({ ok: true, value: { default_payment_terms_days: 0 } });
  });
});

describe("the factor's defaults", () => {
  const form = (over: Record<string, string>) => {
    const f = new FormData();
    f.set("default_payment_terms_days", "30");
    for (const [k, v] of Object.entries(over)) f.set(k, v);
    return f;
  };
  it("a name and a usual fee percent, both optional", () => {
    expect(parseAccountingSettings(form({}))).toMatchObject({ ok: true, value: { factor_name: null, factor_fee_percent: null } });
    expect(parseAccountingSettings(form({ factor_name: " Harbor ", factor_fee_percent: "2.75" }))).toMatchObject({ ok: true, value: { factor_name: "Harbor", factor_fee_percent: 2.75 } });
  });
  it("refuses a long name and a bad percent", () => {
    expect(parseAccountingSettings(form({ factor_name: "x".repeat(101), factor_fee_percent: "1.234" }))).toEqual({ ok: false, fieldErrors: { factor_name: "too_long", factor_fee_percent: "percent_invalid" } });
  });
});
