// The payroll forms (Phase 10): pay terms, a one-off amount, a payment.
// Server-side parsing: every field gets its value or one error code
// (src/lib/errors/messages.ts). Money is typed in dollars and kept in integer
// cents; rates per mile are typed in dollars too, up to three decimals, and
// kept in mills ("0.625" is 625; migration 0028);
// percents with up to two decimals. Pure: the forms and the seed import it.
import { isCalendarDate } from "@/lib/accounting/dates";
import { withValues } from "@/lib/errors/messages";
import { parseDollarsToCents, parseRateToMills } from "@/lib/format/money";
import type { DriverPaymentMethod, PayItemKind, PayMethod } from "@/types/database";
import {
  isDriverPaymentMethod,
  isPayItemKind,
  isPayMethod,
  MAX_ESCROW_TARGET_CENTS,
  MAX_ESCROW_WEEKLY_CENTS,
  MAX_ITEM_CENTS,
  MAX_ITEM_NOTE,
  MAX_PAYMENT_REFERENCE,
  MAX_RATE_MILLS,
} from "./model";

/** The fields of driver_pay_terms a person writes. */
export interface PayTermsFields {
  pay_method: PayMethod;
  loaded_rate_mills: number | null;
  empty_rate_mills: number | null;
  pay_percent: number | null;
  percent_includes_fuel: boolean;
  detention_share_pct: number;
  escrow_weekly_cents: number;
  escrow_target_cents: number | null;
}

export interface PayItemFields {
  kind: PayItemKind;
  item_on: string;
  amount_cents: number;
  note: string | null;
  load_id: string | null;
}

type Input = FormData | Record<string, string>;
const raw = (input: Input, key: string): string => {
  const v = input instanceof FormData ? input.get(key) : Object.hasOwn(input, key) ? input[key] : undefined;
  return typeof v === "string" ? v.trim() : "";
};
const chars = (s: string) => [...s].length;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERCENT = /^(\d{1,3})(\.\d{1,2})?$/;

/** A percent with up to two decimals from 0 to 100, or null for anything else. */
export function parsePercent(v: string): number | null {
  const s = v.trim().replace(/%$/, "").trim();
  if (!PERCENT.test(s)) return null;
  const n = Number(s);
  return n <= 100 ? n : null;
}

/**
 * Codes: required, invalid_choice, invalid_money, invalid_rate, invalid_percent,
 * out_of_range, loaded_rate_zero (per mile), escrow_weekly_over_target,
 * escrow_weekly_required (a target needs a weekly amount). The table's checks
 * (migrations 0015, 0024) state the same rules.
 */
export function parsePayTerms(input: Input): { ok: true; value: PayTermsFields } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const money = (key: string, max: number, required: boolean, rate = false): number | null => {
    const v = raw(input, key);
    if (v === "") {
      if (required) errors[key] = "required";
      return null;
    }
    // A rate per mile is in mills, up to three decimals of a dollar (owner decision 2026-11-17); other money in cents.
    const cents = rate ? parseRateToMills(v) : parseDollarsToCents(v);
    if (cents === null) errors[key] = rate ? "invalid_rate" : "invalid_money";
    else if (cents > max) errors[key] = "out_of_range";
    return cents;
  };
  const percent = (key: string, required: boolean, positive: boolean): number | null => {
    const v = raw(input, key);
    if (v === "") {
      if (required) errors[key] = "required";
      return null;
    }
    const p = parsePercent(v);
    if (p === null) errors[key] = "invalid_percent";
    else if (positive && p === 0) errors[key] = "out_of_range";
    return p;
  };
  const method = raw(input, "pay_method");
  if (!isPayMethod(method)) errors.pay_method = method === "" ? "required" : "invalid_choice";
  const perMile = method === "per_mile";
  const loaded = perMile ? money("loaded_rate", MAX_RATE_MILLS, true, true) : null;
  if (loaded === 0) errors.loaded_rate = "loaded_rate_zero";
  const pct = method === "percent" ? percent("pay_percent", true, true) : null;
  const empty = money("empty_rate", MAX_RATE_MILLS, false, true);
  const detention = percent("detention_share_pct", false, false);
  const weekly = money("escrow_weekly", MAX_ESCROW_WEEKLY_CENTS, false);
  const target = money("escrow_target", MAX_ESCROW_TARGET_CENTS, false);
  if (target === 0) errors.escrow_target = "out_of_range";
  else if (target !== null && errors.escrow_weekly === undefined && errors.escrow_target === undefined) {
    if (!weekly) errors.escrow_weekly = "escrow_weekly_required";
    else if (weekly > target) errors.escrow_weekly = "escrow_weekly_over_target";
  }
  const fuel = method === "percent" && (raw(input, "percent_includes_fuel") === "on" || raw(input, "percent_includes_fuel") === "true");
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: {
      pay_method: method as PayMethod,
      loaded_rate_mills: loaded,
      empty_rate_mills: empty,
      pay_percent: pct,
      percent_includes_fuel: fuel,
      detention_share_pct: detention ?? 0,
      escrow_weekly_cents: weekly ?? 0,
      escrow_target_cents: target,
    },
  };
}

/**
 * Codes: required, invalid_choice, invalid_date, date_window:<from>:<to> (a
 * day outside `window`, itemDateWindow), invalid_money, amount_not_positive,
 * out_of_range, too_long, invalid.
 */
export function parsePayItem(input: Input, window?: { from: string; to: string }): { ok: true; value: PayItemFields } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const kind = raw(input, "kind");
  if (!isPayItemKind(kind)) errors.kind = kind === "" ? "required" : "invalid_choice";
  const day = raw(input, "item_on");
  if (day === "") errors.item_on = "required";
  else if (!isCalendarDate(day)) errors.item_on = "invalid_date";
  else if (window && (day < window.from || day > window.to)) errors.item_on = withValues("date_window", window.from, window.to);
  const amountRaw = raw(input, "amount");
  let amount = 0;
  if (amountRaw === "") errors.amount = "required";
  else {
    const cents = parseDollarsToCents(amountRaw);
    if (cents === null) errors.amount = "invalid_money";
    else if (cents === 0) errors.amount = "amount_not_positive";
    else if (cents > MAX_ITEM_CENTS) errors.amount = "out_of_range";
    else amount = cents;
  }
  const note = raw(input, "note");
  if (chars(note) > MAX_ITEM_NOTE) errors.note = "too_long";
  const load = raw(input, "load_id");
  if (load !== "" && !UUID.test(load)) errors.load_id = "invalid";
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { kind: kind as PayItemKind, item_on: day, amount_cents: amount, note: note === "" ? null : note, load_id: load === "" ? null : load.toLowerCase() } };
}

/** The payment form: its day, method and reference. Codes: required, invalid_date, invalid_choice, too_long. */
export function parsePayment(input: Input): { ok: true; value: { paid_on: string; method: DriverPaymentMethod; reference: string | null } } | { ok: false; fieldErrors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const day = raw(input, "paid_on");
  if (day === "") errors.paid_on = "required";
  else if (!isCalendarDate(day)) errors.paid_on = "invalid_date";
  const method = raw(input, "payment_method");
  if (!isDriverPaymentMethod(method)) errors.payment_method = method === "" ? "required" : "invalid_choice";
  const reference = raw(input, "payment_reference");
  if (chars(reference) > MAX_PAYMENT_REFERENCE) errors.payment_reference = "too_long";
  if (Object.keys(errors).length > 0) return { ok: false, fieldErrors: errors };
  return { ok: true, value: { paid_on: day, method: method as DriverPaymentMethod, reference: reference === "" ? null : reference } };
}
