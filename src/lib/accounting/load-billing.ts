// What the load card's Billing section shows and offers (Phase 5, task 4):
// the load's live invoice (the one not void), the voided ones before it, and
// the invoice actions for an accounting editor, by the same rules the
// invoice functions apply (rules.ts). Pure: the card (server) imports it.
import type { BillingStatus, InvoiceStatus, LoadStatus } from "@/types/database";
import { isOverdue } from "./dates";
import { invoiceOffers } from "./rules";

/** What the section needs of an invoice (load_invoice_summary). */
export type CardInvoice = { id: string; sequence: number; invoice_number: string; status: InvoiceStatus; issued_on: string; due_on: string; paid_on: string | null };

export type LoadBillingView<I extends CardInvoice = CardInvoice> = {
  /** The invoice that is not void, if any (one per load at most). */
  live: I | null;
  /** Voided invoices, newest first. */
  voided: I[];
  /** The live invoice is issued and past its due date today. */
  overdue: boolean;
  offers: {
    /** Create invoice: a delivered load in Ready to bill, or a cancelled one with TONU, without a live invoice. */
    create: boolean;
    markPaid: boolean;
    void: boolean;
    /** Not ready to bill yet: the way there is the status dialog's billing move. */
    moveToReady: boolean;
  };
  /** One muted line when there is nothing else to say, or null. */
  hint: string | null;
};

/**
 * The Billing section of a load, or null when there is none to show: before
 * delivery, without invoices. A cancelled load has one only for its TONU
 * (`tonu_cents`, the sum of its TONU charges; never an imported load). `can.bill` is accounting edit; with the room's
 * Accounting off nobody acts here. `today` is todayIn of the room.
 */
export function loadBilling<I extends CardInvoice>(
  l: { status: LoadStatus; billing_status: BillingStatus; tonu_cents?: number; imported?: boolean },
  invoices: readonly I[],
  can: { bill: boolean; accountingOff?: boolean },
  today: string,
): LoadBillingView<I> | null {
  const tonu = l.status === "cancelled" && l.imported !== true && (l.tonu_cents ?? 0) > 0;
  if (l.status !== "delivered" && !tonu && invoices.length === 0) return null;
  const sorted = [...invoices].sort((a, b) => b.sequence - a.sequence);
  const live = sorted.find((i) => i.status !== "void") ?? null;
  const voided = sorted.filter((i) => i.status === "void");
  const acts = can.bill && !can.accountingOff;
  const paying = live ? invoiceOffers(live, acts) : { markPaid: false, void: false };
  const create = acts && ((l.status === "delivered" && l.billing_status === "ready_to_bill") || (tonu && l.billing_status === "not_ready")) && live === null;
  const moveToReady = acts && l.status === "delivered" && (l.billing_status === "not_ready" || l.billing_status === "missing_paperwork");
  let hint: string | null = null;
  if (live === null) {
    if (moveToReady) hint = "Move this load to Ready to bill to create its invoice.";
    else if (l.billing_status === "ready_to_bill" && !acts) hint = "Ready to bill. Accounting creates the invoice.";
    else if (!create) hint = "No invoice yet.";
  }
  return {
    live,
    voided,
    overdue: live !== null && isOverdue(live, today),
    offers: { create, markPaid: paying.markPaid, void: paying.void, moveToReady },
    hint,
  };
}
