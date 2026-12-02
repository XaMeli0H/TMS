// The accounting settings form (Settings → Accounting, admin:edit): the
// carrier's lines, Remit to, the invoice's footer and the default payment
// terms. Parsed here, written by saveAccountingSettings. Pure.
import { parsePercent2 } from "@/lib/percent";
import { MAX_FACTOR_NAME } from "./factor";
import { MAX_CARRIER_DETAILS, MAX_INVOICE_FOOTER, MAX_REMIT_TO, MAX_TERMS_DAYS } from "./model";

export type AccountingSettingsInput = {
  carrier_details: string | null;
  remit_to: string | null;
  invoice_footer: string | null;
  default_payment_terms_days: number;
  /** The factor's defaults (0047), filled into Mark factored. */
  factor_name: string | null;
  factor_fee_percent: number | null;
};

/** Text of a multi-line field: trimmed, line ends as "\n", blank lines at either end dropped; empty → null. */
function multiline(v: FormDataEntryValue | null): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\r\n?/g, "\n").trim();
  return t === "" ? null : t;
}

/**
 * The posted settings, or field errors: carrier_details and remit_to at most
 * 500 characters, invoice_footer at most 2000 (too_long); the default terms a
 * whole number of days 0..180 (required; terms_days_invalid for anything
 * that is not a whole number, terms_days_out_of_range above 180: QA MON-6); the factor's name at
 * most 100 characters, its usual fee a percent with two decimals at most; both
 * may be empty.
 */
export function parseAccountingSettings(form: FormData): { ok: true; value: AccountingSettingsInput } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const carrier = multiline(form.get("carrier_details"));
  const remit = multiline(form.get("remit_to"));
  const footer = multiline(form.get("invoice_footer"));
  if (carrier !== null && carrier.length > MAX_CARRIER_DETAILS) errors.carrier_details = "too_long";
  if (remit !== null && remit.length > MAX_REMIT_TO) errors.remit_to = "too_long";
  if (footer !== null && footer.length > MAX_INVOICE_FOOTER) errors.invoice_footer = "too_long";
  const rawTerms = form.get("default_payment_terms_days");
  const termsText = typeof rawTerms === "string" ? rawTerms.trim() : "";
  let terms = 0;
  if (termsText === "") errors.default_payment_terms_days = "required";
  else if (!/^\d+$/.test(termsText)) errors.default_payment_terms_days = "terms_days_invalid";
  else if (Number(termsText) > MAX_TERMS_DAYS) errors.default_payment_terms_days = "terms_days_out_of_range";
  else terms = Number(termsText);
  const line = (key: string) => {
    const t = form.get(key);
    return typeof t === "string" ? t.trim() : "";
  };
  const factor = line("factor_name");
  if (factor.length > MAX_FACTOR_NAME) errors.factor_name = "too_long";
  const feeText = line("factor_fee_percent");
  const fee = feeText === "" ? null : parsePercent2(feeText);
  if (feeText !== "" && fee === null) errors.factor_fee_percent = "percent_invalid";
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { carrier_details: carrier, remit_to: remit, invoice_footer: footer, default_payment_terms_days: terms, factor_name: factor === "" ? null : factor, factor_fee_percent: fee } };
}
