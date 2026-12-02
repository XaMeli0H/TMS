// The Factored mark on an issued invoice (migration 0047): who bought it, on
// which day, the fee kept and the money advanced. A mark, not a state: the
// invoice stays issued until it is paid. The database decides (invoice_factor,
// invoice_unfactor); these are its refusals in its order. Pure.
import { isUuid } from "@/lib/shell/choices";
import type { InvoiceStatus } from "@/types/database";
import { daysBetween, isCalendarDate } from "./dates";
import { MAX_VOID_REASON } from "./model";

export const MAX_FACTOR_NAME = 100;
/** Invoices in one factoring file. */
export const MAX_FACTOR_EXPORT = 100;

/** The fee of a total in cents at `percent` (two decimals at most), rounded to the cent; integer arithmetic. */
export function factorFeeCents(totalCents: number, percent: number): number {
  return Math.round((totalCents * Math.round(percent * 100)) / 10_000);
}

export type FactorInput = { on: string; name: string; fee_cents: number | null; advance_cents: number | null };
export type FactorRefusal = "invoice_not_issued" | "invoice_factored" | "factored_date_invalid" | "invalid_input" | "factor_amounts_invalid";

/** Why invoice_factor would refuse, or null. `today` is todayIn of the room. */
export function factorProblem(inv: { status: InvoiceStatus; issued_on: string; total_cents: number; factored_on: string | null }, f: FactorInput, today: string): FactorRefusal | null {
  if (inv.status !== "issued") return "invoice_not_issued";
  if (inv.factored_on !== null) return "invoice_factored";
  if (!isCalendarDate(f.on) || daysBetween(today, f.on) > 0 || daysBetween(inv.issued_on, f.on) < 0) return "factored_date_invalid";
  const name = f.name.trim();
  if (name === "" || name.length > MAX_FACTOR_NAME) return "invalid_input";
  if (f.fee_cents === null || f.advance_cents === null || f.fee_cents < 0 || f.advance_cents < 0 || f.fee_cents + f.advance_cents > inv.total_cents) return "factor_amounts_invalid";
  return null;
}

export type UnfactorRefusal = "invoice_not_issued" | "not_factored" | "reason_required" | "reason_too_long";

/** Why invoice_unfactor would refuse, or null: until paid, with a reason. */
export function unfactorProblem(inv: { status: InvoiceStatus; factored_on: string | null }, reason: string | null): UnfactorRefusal | null {
  if (inv.status !== "issued") return "invoice_not_issued";
  if (inv.factored_on === null) return "not_factored";
  const r = (reason ?? "").trim();
  if (r === "") return "reason_required";
  if (r.length > MAX_VOID_REASON) return "reason_too_long";
  return null;
}

/** The invoices of a factoring file ("id,id,…"): 1 to 100 distinct ids; null for anything else. */
export function parseFactorIds(raw: string | null): string[] | null {
  if (raw === null || raw === "") return null;
  const ids = [...new Set(raw.split(","))];
  return ids.length <= MAX_FACTOR_EXPORT && ids.every(isUuid) ? ids : null;
}
