import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { paymentMethodLabel } from "@/lib/accounting/model";
import { formatDate } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import { CHARGE_KINDS } from "@/lib/loads/model";
import type { InvoiceLine, InvoiceListRow } from "@/types/database";
import { PrintButton } from "./print-button";

const kindLabel = (k: string) => CHARGE_KINDS.find((c) => c.value === k)?.label ?? k;
const LABEL = "m-0 mb-1 text-label uppercase tracking-[.07em] text-muted";
/** On a phone's screen only (docs/mobile.md): `max-md:not-print:`, since a printed US Letter page is narrower than 768px too and paper must not change. */
const PHONE_ARTICLE = "max-md:not-print:gap-5 max-md:not-print:px-4 max-md:not-print:py-5 max-md:not-print:text-[14px]";

/** A block with a small heading, named by it (a region). */
function Block({ id, title, children, className }: { id: string; title: string; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={className}>
      <h2 id={id} className={LABEL}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Multi-line text as typed (line ends kept), never markup. */
const Lines = ({ text, className }: { text: string; className?: string }) => <p className={cx("m-0 whitespace-pre-line", className)}>{text}</p>;

/** "Columbus, OH · Nov 3, 2026". */
function stopLine(city: string | null, state: string | null, on: string | null): string {
  const where = city ? [city, state].filter(Boolean).join(", ") : "—";
  return on ? `${where} · ${formatDate(on)}` : where;
}

/**
 * The printable invoice (Phase 5): the browser prints it, or saves it as a
 * PDF, on US Letter. Light colours whatever the theme (data-theme="light"),
 * no app shell; the toolbar (Print, back) is hidden in print. Everything about
 * the invoice comes from its stored snapshot (`invoice`, `lines`): the
 * customer, the route, the lines and the total stay what was issued whatever
 * changes on the load or the customer later. So do the room's name, the
 * carrier's lines, Remit to and the footer: copied from the room's
 * accounting settings when the invoice was issued (invoice_create), never
 * read from the settings as they are now. All text is rendered as text.
 */
/** The customer's MC number labelled as on the customer card ("MC 123456"); a stored value that already names itself is kept. */
export function mcLine(mc: string): string {
  return /^\d+$/.test(mc.trim()) ? `MC ${mc.trim()}` : mc;
}

export function InvoiceSheet(p: { invoice: InvoiceListRow; lines: InvoiceLine[]; tz: string; backHref: string }) {
  const { invoice: inv, lines, tz } = p;
  const cityLine = [[inv.customer_city, inv.customer_state].filter(Boolean).join(", "), inv.customer_zip].filter(Boolean).join(" ");
  // Values that must stay on one line (the invoice number above all); a long customer reference may wrap.
  const meta: [string, string, boolean?][] = [
    ["Invoice number", inv.invoice_number],
    ["Invoice date", formatDate(inv.issued_on)],
    ["Due date", formatDate(inv.due_on)],
    ["Terms", `Net ${inv.payment_terms_days}`],
    ["Load", inv.load_number],
    ...(inv.customer_ref ? [["Customer reference", inv.customer_ref, true] as [string, string, boolean]] : []),
  ];
  return (
    <main data-theme="light" className="min-h-screen bg-bg text-text print:min-h-0">
      <div className="flex items-center justify-between gap-3 border-b border-line px-[18px] py-2.5 print:hidden max-md:flex-wrap max-md:px-4">
        <Link href={p.backHref} className={buttonClass("ghost")}>
          Back to accounting
        </Link>
        {inv.carrier_details && inv.remit_to ? null : (
          <span className="text-secondary text-muted max-md:order-last max-md:basis-full">Issued without company details or Remit to. Add them in Settings, Accounting, for new invoices.</span>
        )}
        <PrintButton />
      </div>
      <article className={`mx-auto flex max-w-[8.5in] flex-col gap-6 px-[0.6in] py-[0.5in] text-[12px] leading-[1.45] print:max-w-none print:p-0 ${PHONE_ARTICLE}`}>
        <header className="flex items-start justify-between gap-6 max-md:not-print:flex-col-reverse max-md:not-print:gap-4">
          <Block id="invoice-from" title="From" className="min-w-0">
            {inv.carrier_details ? <Lines text={inv.carrier_details} className="font-semibold" /> : <p className="m-0 font-semibold">{inv.carrier_name}</p>}
          </Block>
          <div className="flex flex-col items-end gap-2 text-right max-md:not-print:items-start max-md:not-print:text-left">
            <h1 className="m-0 text-[22px] font-[650] tracking-[-.01em]">
              Invoice <span className="num whitespace-nowrap">{inv.invoice_number}</span>
            </h1>
            {inv.status === "paid" ? (
              <div role="status" className="rounded-small border-2 border-ok px-3 py-1 text-ok">
                <div className="text-[18px] font-[750] uppercase tracking-[.12em]">Paid</div>
                <div className="num text-secondary">
                  {[inv.paid_on ? formatDate(inv.paid_on) : null, inv.payment_method ? paymentMethodLabel(inv.payment_method) : null, inv.payment_reference].filter(Boolean).join(" · ")}
                </div>
              </div>
            ) : null}
            {inv.status === "void" ? (
              <div role="status" className="max-w-[3in] rounded-small border-2 border-bad px-3 py-1 text-bad">
                <div className="text-[18px] font-[750] uppercase tracking-[.12em]">Void</div>
                <div className="num break-words text-secondary">{[inv.voided_at ? formatDate(inv.voided_at, tz) : null, inv.void_reason].filter(Boolean).join(" · ")}</div>
              </div>
            ) : null}
          </div>
        </header>

        <div className="grid grid-cols-3 gap-6 max-md:not-print:grid-cols-1 max-md:not-print:gap-4">
          <Block id="invoice-bill-to" title="Bill to" className="min-w-0 break-words">
            <p className="m-0 font-semibold">{inv.customer_name}</p>
            {inv.customer_address_line1 ? <p className="m-0">{inv.customer_address_line1}</p> : null}
            {cityLine ? <p className="m-0">{cityLine}</p> : null}
            {inv.customer_mc_number ? <p className="m-0">{mcLine(inv.customer_mc_number)}</p> : null}
            {inv.customer_billing_email ? <p className="m-0">{inv.customer_billing_email}</p> : null}
          </Block>
          {inv.remit_to ? (
            <Block id="invoice-remit-to" title="Remit to" className="min-w-0 break-words">
              <Lines text={inv.remit_to} />
            </Block>
          ) : (
            <div />
          )}
          <Block id="invoice-details" title="Invoice details">
            {/* The values never wrap (an invoice number on two lines misreads); the label column gives way. */}
            <dl className="num m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5">
              {meta.map(([k, v, wraps]) => (
                <div key={k} className="contents">
                  <dt className="min-w-0 break-words text-muted">{k}</dt>
                  <dd className={wraps ? "m-0 max-w-[1.6in] break-words text-right" : "m-0 whitespace-nowrap text-right"}>{v}</dd>
                </div>
              ))}
            </dl>
          </Block>
        </div>

        <Block id="invoice-route" title="Route">
          <p className="num m-0">
            <span className="text-muted">Pickup </span>
            {stopLine(inv.pickup_city, inv.pickup_state, inv.pickup_on)}
            <span className="text-muted"> · Delivery </span>
            {stopLine(inv.delivery_city, inv.delivery_state, inv.delivery_on)}
          </p>
        </Block>

        <table className="num w-full border-collapse text-left">
          <thead>
            <tr className="text-label uppercase tracking-[.07em] text-muted">
              <th scope="col" className="border-b border-text2 py-1.5 font-normal">
                Description
              </th>
              <th scope="col" className="border-b border-text2 py-1.5 text-right font-normal">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="break-words border-b border-line py-1.5 pr-4">{l.description ? `${kindLabel(l.kind)} · ${l.description}` : kindLabel(l.kind)}</td>
                <td className="whitespace-nowrap border-b border-line py-1.5 text-right">{formatCents(l.amount_cents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="text-[14px] font-[700]">
              <th scope="row" className="pt-2 text-left">
                Total
              </th>
              <td className="whitespace-nowrap pt-2 text-right">{formatCents(inv.total_cents)}</td>
            </tr>
          </tfoot>
        </table>

        {inv.invoice_footer ? (
          <footer className="border-t border-line pt-3 text-text2">
            <Lines text={inv.invoice_footer} />
          </footer>
        ) : null}
      </article>
    </main>
  );
}
