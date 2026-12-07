// The customer form's server-side schema. Pure.
import { parseForm, type FieldSpec, type ParseResult } from "@/lib/masterdata/form";
import { parseDollarsToCents } from "@/lib/format/money";
import { CREDIT_STATUSES, CUSTOMER_STATUSES } from "./model";

/** The database bound of credit_limit_cents: $1,000,000,000.00. */
export const MAX_CREDIT_LIMIT_CENTS = 100_000_000_000;

/** Payment terms when the field is left empty (Net 30). */
export const DEFAULT_PAYMENT_TERMS_DAYS = 30;

/** Digits of an FMCSA number after an optional prefix ("MC", "USDOT", "DOT") and separators; 1–8 digits, else null. */
function docketDigits(raw: string, prefix: RegExp): string | null {
  const d = raw.trim().replace(prefix, "").replace(/[\s#.-]/g, "");
  return /^\d{1,8}$/.test(d) ? d : null;
}

/** "MC-123456", "mc 123456", "123456" → "123456" (leading zeros kept); letters left over or more than 8 digits → null. */
export function normalizeMcNumber(raw: string): string | null {
  return docketDigits(raw, /^mc/i);
}

/** "USDOT 2213456", "DOT# 2213456", "2213456" → "2213456"; otherwise null. */
export function normalizeDotNumber(raw: string): string | null {
  return docketDigits(raw, /^(us)?dot/i);
}

/** Fields in spec order; MC and DOT numbers are checked separately (normalizeMcNumber). */
export const CUSTOMER_FORM_SCHEMA = {
  name: { kind: "text", required: true, max: 200 },
  status: { kind: "enum", values: CUSTOMER_STATUSES.map((s) => s.value), required: true },
  mc_number: { kind: "text", max: 40 },
  dot_number: { kind: "text", max: 40 },
  contact_name: { kind: "text", max: 100 },
  phone: { kind: "phone" },
  email: { kind: "email" },
  billing_email: { kind: "email" },
  address_line1: { kind: "text", max: 200 },
  city: { kind: "text", max: 100 },
  state: { kind: "state" },
  zip: { kind: "zip" },
  payment_terms_days: { kind: "int", min: 0, max: 180 },
  notes: { kind: "text", max: 2000 },
  credit_status: { kind: "enum", values: CREDIT_STATUSES.map((s) => s.value) },
  factoring_status: { kind: "enum", values: CREDIT_STATUSES.map((s) => s.value) },
  rating: { kind: "int", min: 1, max: 5 },
} satisfies Record<string, FieldSpec>;

/** Parses a posted customer: MC and DOT numbers as digits, empty payment terms as Net 30. */
export function parseCustomerForm(input: FormData | Record<string, string>): ParseResult {
  const r = parseForm(input, CUSTOMER_FORM_SCHEMA);
  const fieldErrors: Record<string, string> = r.ok ? {} : { ...r.fieldErrors };
  const value = r.ok ? { ...r.value } : null;

  for (const [key, normalize] of [
    ["mc_number", normalizeMcNumber],
    ["dot_number", normalizeDotNumber],
  ] as const) {
    if (fieldErrors[key]) continue;
    const raw = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
    const s = typeof raw === "string" ? raw.trim() : "";
    if (s === "") {
      if (value) value[key] = null;
      continue;
    }
    const digits = normalize(s);
    if (digits === null) fieldErrors[key] = "invalid";
    else if (value) value[key] = digits;
  }

  // The credit limit is typed in dollars and stored in cents.
  const limitRaw = input instanceof FormData ? input.get("credit_limit_cents") : Object.hasOwn(input, "credit_limit_cents") ? input.credit_limit_cents : undefined;
  const limit = typeof limitRaw === "string" ? limitRaw.trim() : "";
  let limitCents: number | null = null;
  if (limit !== "") {
    const cents = parseDollarsToCents(limit);
    if (cents === null) fieldErrors.credit_limit_cents = "invalid_money";
    else if (cents > MAX_CREDIT_LIMIT_CENTS) fieldErrors.credit_limit_cents = "out_of_range";
    else limitCents = cents;
  }

  if (Object.keys(fieldErrors).length > 0 || !value) return { ok: false, fieldErrors };
  if (value.payment_terms_days === null) value.payment_terms_days = DEFAULT_PAYMENT_TERMS_DAYS;
  for (const key of ["credit_status", "factoring_status"] as const) if (value[key] === null) value[key] = "unknown";
  return { ok: true, value: { ...value, credit_limit_cents: limitCents } };
}
