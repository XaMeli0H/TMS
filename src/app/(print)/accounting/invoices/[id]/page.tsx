import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { InvoiceSheet } from "@/components/accounting/invoice-sheet";
import { getInvoice } from "@/lib/accounting/queries";
import { ACCOUNTING_PATH } from "@/lib/accounting/screen";
import { requireModule } from "@/lib/auth/guards";

/** One read per request for the page and its title (React's per-request cache). */
const invoiceOf = cache((organizationId: string, id: string) => getInvoice(organizationId, id));

/** The title is the file name the browser proposes for Save as PDF: the invoice number. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const session = await requireModule("accounting", "view");
  const found = await invoiceOf(session.organization.id, (await params).id);
  return { title: found ? `${found.invoice.invoice_number} · ${session.organization.name}` : "Invoice · TMS" };
}

const TAB_OF = { issued: "billed", paid: "paid", void: "void" } as const;

/**
 * The printable invoice (Phase 5): outside the app shell, for the browser's
 * print and Save as PDF. Guarded at accounting view; an id that is not an
 * invoice of the active room (another room's, malformed, gone) is a 404.
 * The read is bound to the session's room. Everything printed, the room's
 * own lines included, is the invoice's snapshot: editing the accounting
 * settings later does not change an invoice already issued.
 */
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireModule("accounting", "view");
  const { id } = await params;
  const organizationId = session.organization.id;
  const found = await invoiceOf(organizationId, id);
  if (!found) notFound();
  return (
    <InvoiceSheet
      invoice={found.invoice}
      lines={found.lines}
      tz={session.timezone}
      backHref={`${ACCOUNTING_PATH}?tab=${TAB_OF[found.invoice.status]}`}
    />
  );
}
