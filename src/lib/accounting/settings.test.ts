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
      value: { carrier_details: "Demo Carrier LLC\nMC 123456", remit_to: null, invoice_footer: null, default_payment_terms_days: 30 },
    });
  });
  it("bounds the lengths and the terms", () => {
    const r = parseAccountingSettings(form({ carrier_details: "x".repeat(501), remit_to: "x".repeat(501), invoice_footer: "x".repeat(2001), default_payment_terms_days: "181" }));
    expect(r).toEqual({ ok: false, fieldErrors: { carrier_details: "too_long", remit_to: "too_long", invoice_footer: "too_long", default_payment_terms_days: "out_of_range" } });
    expect(parseAccountingSettings(form({ default_payment_terms_days: "" }))).toEqual({ ok: false, fieldErrors: { default_payment_terms_days: "required" } });
    expect(parseAccountingSettings(form({ default_payment_terms_days: "-1" }))).toEqual({ ok: false, fieldErrors: { default_payment_terms_days: "out_of_range" } });
    expect(parseAccountingSettings(form({ default_payment_terms_days: "7.5" }))).toEqual({ ok: false, fieldErrors: { default_payment_terms_days: "out_of_range" } });
    expect(parseAccountingSettings(form({ default_payment_terms_days: "0" }))).toMatchObject({ ok: true, value: { default_payment_terms_days: 0 } });
  });
});
