import { invoicesCsv } from "@/lib/accounting/csv";
import { isLoadsTab } from "@/lib/accounting/model";
import { getInvoicesForExport } from "@/lib/accounting/queries";
import { parseAccountingState } from "@/lib/accounting/screen";
import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";

/**
 * CSV of an invoice tab of /accounting with its search (every page), of the
 * active room: number, customer, load, reference, dates, amount, state and
 * payment. Ready to bill and Papers complete list loads, not invoices: they have no export (404).
 */
export async function GET(request: Request) {
  const session = await requireModule("accounting", "view");
  const state = parseAccountingState(Object.fromEntries(new URL(request.url).searchParams));
  if (isLoadsTab(state.tab)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const rows = await getInvoicesForExport(session.organization.id, state.tab, {
    q: state.q,
    ...(state.qbo === "new" ? { notExported: true } : {}),
    ...(state.factored ? { factored: state.factored } : {}),
  });
  return new Response(invoicesCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="invoices-${state.tab}-${todayIn(session.timezone)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
