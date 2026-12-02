// What the invoice functions refuse (migration 0010), in their order, for the
// screens to offer only what will pass and to explain a refusal before the
// round trip. The database decides; scripts/qa-loads-parity.ts compares the
// creation rule with invoice_create. Pure.
import type { BillingStatus, InvoiceStatus, LoadStatus } from "@/types/database";
import { daysBetween, isCalendarDate } from "./dates";
import { isPaymentMethod, MAX_PAYMENT_REFERENCE, MAX_VOID_REASON } from "./model";
import { paperMissingCode, type InvoicePaper } from "./papers";

export type CreateRefusal = "not_delivered" | "not_ready_to_bill" | "invoice_exists" | "issue_date_invalid" | "no_charges" | `${InvoicePaper}_missing`;

/**
 * Why invoice_create would refuse the load, or null: only a delivered load
 * (not_delivered) in ready_to_bill (not_ready_to_bill) without a live invoice
 * (invoice_exists); the invoice date from the delivery day through today, in
 * the room's zone (issue_date_invalid); at least one charge and a total above
 * zero (no_charges); then the first paper the load lacks (company rules,
 * 2026-11-16: `papers_missing` as papersMissing gives it, in INVOICE_PAPERS
 * order): rate_confirmation_missing, bol_missing, pod_missing.
 *
 * A cancelled load that was not imported may be billed for its TONU (0047):
 * billing not_ready, the date from the day of the cancellation; the caller
 * gives `charge_count` and `total_cents` of the TONU lines alone and
 * `papers_missing` by TONU_PAPERS.
 */
export function createInvoiceProblem(
  l: { status: LoadStatus; billing_status: BillingStatus; has_live_invoice: boolean; delivered_on: string | null; cancelled_on?: string | null; imported?: boolean; charge_count: number; total_cents: number; papers_missing: readonly InvoicePaper[] },
  issuedOn: string,
  today: string,
): CreateRefusal | null {
  const tonu = l.status === "cancelled" && l.imported !== true;
  if (l.status !== "delivered" && !tonu) return "not_delivered";
  const from = tonu ? (l.cancelled_on ?? null) : l.delivered_on;
  if (l.billing_status !== (tonu ? "not_ready" : "ready_to_bill")) return "not_ready_to_bill";
  if (l.has_live_invoice) return "invoice_exists";
  if (!isCalendarDate(issuedOn) || daysBetween(today, issuedOn) > 0 || (from !== null && daysBetween(from, issuedOn) < 0)) return "issue_date_invalid";
  if (l.charge_count === 0 || l.total_cents <= 0) return "no_charges";
  if (l.papers_missing.length > 0) return paperMissingCode(l.papers_missing[0]);
  return null;
}

export type PaymentInput = { paid_on: string; amount_cents: number | null; method: string; reference: string | null };
export type PaymentRefusal = "invoice_not_issued" | "paid_date_invalid" | "amount_mismatch" | "invalid_choice" | "invalid_input";

/**
 * Why invoice_mark_paid would refuse the payment, or null: an issued invoice
 * only (invoice_not_issued); paid from the invoice date through today
 * (paid_date_invalid); exactly the total, no partial payments
 * (amount_mismatch); a listed method (invalid_choice); a reference of at most
 * 100 characters (invalid_input).
 */
export function markPaidProblem(inv: { status: InvoiceStatus; issued_on: string; total_cents: number }, p: PaymentInput, today: string): PaymentRefusal | null {
  if (inv.status !== "issued") return "invoice_not_issued";
  if (!isCalendarDate(p.paid_on) || daysBetween(today, p.paid_on) > 0 || daysBetween(inv.issued_on, p.paid_on) < 0) return "paid_date_invalid";
  if (p.amount_cents === null || p.amount_cents !== inv.total_cents) return "amount_mismatch";
  if (!isPaymentMethod(p.method)) return "invalid_choice";
  if ((p.reference ?? "").trim().length > MAX_PAYMENT_REFERENCE) return "invalid_input";
  return null;
}

export type VoidRefusal = "invoice_not_issued" | "invoice_factored" | "reason_required" | "reason_too_long";

/** Why invoice_void would refuse, or null: an issued invoice only (a paid one stays), not while it is marked Factored, with a non-blank reason of at most 500 characters. */
export function voidProblem(inv: { status: InvoiceStatus; factored_on?: string | null }, reason: string | null): VoidRefusal | null {
  if (inv.status !== "issued") return "invoice_not_issued";
  if (inv.factored_on != null) return "invoice_factored";
  const r = (reason ?? "").trim();
  if (r === "") return "reason_required";
  if (r.length > MAX_VOID_REASON) return "reason_too_long";
  return null;
}

/** What the screens offer on an invoice while issued: Mark paid; Void and Mark factored until it is factored, then Remove mark. */
export function invoiceOffers(inv: { status: InvoiceStatus; factored_on?: string | null }, canEdit: boolean): { markPaid: boolean; void: boolean; factor: boolean; unfactor: boolean } {
  const factored = inv.factored_on != null;
  const open = canEdit && inv.status === "issued";
  return { markPaid: open, void: open && !factored, factor: open && !factored, unfactor: open && factored };
}
