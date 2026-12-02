import { buildQboExport, qboCsv, qboItemNames } from "@/lib/accounting/qbo";
import { getAccountingSettings, getQboExportInvoices, getQboExportLines } from "@/lib/accounting/queries";
import { parseAccountingState, parseQboExportOptions } from "@/lib/accounting/screen";
import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";

const plain = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * The QuickBooks Online invoice file of the Billed or Paid tab of /accounting
 * with its search (src/lib/accounting/qbo.ts), of the active room: the
 * invoices never put into a QuickBooks file, or every one with
 * `include=exported`, or the Billed tab's `qbo=new` filter. A selection over
 * QuickBooks' limit of one file (100 invoices, 1,000 rows) is split in the
 * list's order; `part` picks the file (1 by default). Accounting view, like
 * the CSV export: downloading marks nothing (the screen marks the invoices of
 * a downloaded file for an accounting editor, markInvoicesInQboFile).
 *
 * Headers for the screen: X-Qbo-Part and X-Qbo-Parts, X-Qbo-Invoice-Ids (the
 * file's invoices), X-Qbo-Invoices-After (the invoices of the later files),
 * X-Qbo-Left-Out ("<number>:<reason>,…", invoices that cannot go). 404 on Ready
 * to bill and Void, when nothing can go, or for a file number past the last.
 */
export async function GET(request: Request) {
  const session = await requireModule("accounting", "view");
  const sp = Object.fromEntries(new URL(request.url).searchParams);
  const state = parseAccountingState(sp);
  if (state.tab !== "billed" && state.tab !== "paid") return plain(404, "Not found");
  const { includeExported, part } = parseQboExportOptions(sp);
  const organizationId = session.organization.id;
  const notExported = state.qbo === "new" || !includeExported;

  const [invoices, settings] = await Promise.all([getQboExportInvoices(organizationId, state.tab, { q: state.q, notExported, ...(state.factored ? { factored: state.factored } : {}) }), getAccountingSettings(organizationId)]);
  const lines = await getQboExportLines(
    organizationId,
    invoices.map((i) => i.id),
  );
  const result = buildQboExport(invoices, (id) => lines.get(id) ?? [], qboItemNames(settings?.qbo_item_names));
  const leftOut = result.leftOut.map((l) => `${l.invoice_number}:${l.reason}`).join(",");
  const file = result.files[part - 1];
  if (!file) {
    return new Response(result.files.length === 0 ? "Nothing to export" : "Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Qbo-Parts": String(result.files.length), "X-Qbo-Left-Out": leftOut },
    });
  }
  const after = result.files.slice(part).reduce((n, f) => n + f.invoices.length, 0);
  const parts = result.files.length;
  const name = `quickbooks-invoices-${state.tab}-${todayIn(session.timezone)}${parts > 1 ? `-${part}-of-${parts}` : ""}.csv`;
  return new Response(qboCsv(file.rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
      "X-Qbo-Part": String(part),
      "X-Qbo-Parts": String(parts),
      "X-Qbo-Invoice-Ids": file.invoices.map((i) => i.id).join(","),
      "X-Qbo-Invoices-After": String(after),
      "X-Qbo-Left-Out": leftOut,
    },
  });
}
