import Link from "next/link";
import { CreateInvoiceAction, InvoiceActions } from "@/components/accounting/invoice-forms";
import { Pill } from "@/components/ui/pill";
import { daysOverdue } from "@/lib/accounting/dates";
import { loadBilling } from "@/lib/accounting/load-billing";
import { invoiceStatusLabel } from "@/lib/accounting/model";
import { papersMissingText, type InvoicePaper } from "@/lib/accounting/papers";
import { formatDate } from "@/lib/format/datetime";
import type { BillingStatus, LoadInvoiceSummary, LoadStatus } from "@/types/database";

/** The printable invoice (accounting view). */
export const invoiceHref = (id: string) => `/accounting/invoices/${id}`;

/** "Overdue 1 day", "Overdue 12 days". */
export const overdueText = (days: number) => `Overdue ${days} ${days === 1 ? "day" : "days"}`;

/**
 * The load card's Billing section (Phase 5): the load's invoice — its number
 * (a link to the printable invoice for people with accounting view), state,
 * dates and an overdue mark — the voided ones before it, and for accounting
 * editors the same actions as the Accounting screen: Create invoice on a load
 * in Ready to bill, Mark paid and Void on an issued invoice. A delivered load
 * not ready to bill yet points accounting to the status dialog (`statusHref`).
 * Nothing before delivery. `today` is todayIn of the room. `papersMissing`
 * (company rules): the papers invoice_create still needs, said beside Create
 * invoice ("Add the BOL before invoicing.").
 */
export function LoadBilling(p: {
  load: { id: string; load_number: string; updated_at: string; status: LoadStatus; billing_status: BillingStatus; total_cents: number; tonu_cents?: number };
  invoices: LoadInvoiceSummary[];
  can: { bill: boolean; accountingView: boolean; accountingOff?: boolean };
  today: string;
  statusHref: string;
  papersMissing?: readonly InvoicePaper[];
}) {
  const { load, can, today } = p;
  const view = loadBilling(load, p.invoices, can, today);
  if (!view) return null;
  const { live } = view;
  return (
    <section aria-labelledby={`billing-${load.id}`}>
      <h3 id={`billing-${load.id}`} className="m-0 mb-1.5 text-label font-normal uppercase tracking-[.07em] text-muted">
        Billing
      </h3>
      {live ? (
        <div className="flex flex-col gap-1">
          <div className="num flex flex-wrap items-center gap-x-2 gap-y-1">
            {can.accountingView ? (
              <Link href={invoiceHref(live.id)} className="font-semibold text-text underline underline-offset-2 max-md:-my-2 max-md:inline-flex max-md:min-h-11 max-md:items-center">
                {live.invoice_number}
              </Link>
            ) : (
              <span className="font-semibold">{live.invoice_number}</span>
            )}
            <span className="text-text2">{invoiceStatusLabel(live.status)}</span>
            {view.overdue ? <Pill tone="bad">{overdueText(daysOverdue(live, today))}</Pill> : null}
          </div>
          <p className="num m-0 text-secondary text-muted">
            {[`Issued ${formatDate(live.issued_on)}`, live.status === "paid" && live.paid_on ? `Paid ${formatDate(live.paid_on)}` : `Due ${formatDate(live.due_on)}`].join(" · ")}
          </p>
          {view.offers.markPaid || view.offers.void ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <InvoiceActions
                key={`${live.id}:${load.updated_at}`}
                invoice={{ id: live.id, invoice_number: live.invoice_number, total_cents: load.total_cents, issued_on: live.issued_on }}
                loadVersion={load.updated_at}
                offers={view.offers}
                today={today}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {view.hint ? <p className="m-0 text-text2">{view.hint}</p> : null}
      {view.offers.moveToReady ? (
        <Link href={p.statusHref} scroll={false} className="text-text underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center">
          Move to Ready to bill
        </Link>
      ) : null}
      {view.offers.create && papersMissingText(p.papersMissing ?? []) ? <p className="m-0 text-warn">{papersMissingText(p.papersMissing ?? [])}</p> : null}
      {view.offers.create ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <CreateInvoiceAction key={load.updated_at} load={load} today={today} />
        </div>
      ) : null}
      {view.voided.length > 0 ? (
        <ul className="num m-0 mt-1.5 flex list-none flex-col gap-0.5 p-0 text-secondary text-muted">
          {view.voided.map((i) => (
            <li key={i.id}>
              {i.invoice_number} · Void
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
