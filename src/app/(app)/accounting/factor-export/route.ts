import { parseFactorIds } from "@/lib/accounting/factor";
import { factorCsv } from "@/lib/accounting/factor-csv";
import { getFactorCsvInvoices } from "@/lib/accounting/queries";
import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";

/**
 * The factoring file of the chosen invoices (`ids`, comma-separated, at most
 * 100), of the active room: an id of another room is simply not there.
 * Anything else in `ids` is refused (400).
 */
export async function GET(request: Request) {
  const session = await requireModule("accounting", "view");
  const ids = parseFactorIds(new URL(request.url).searchParams.get("ids"));
  if (ids === null) return new Response("Choose 1 to 100 invoices", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const rows = await getFactorCsvInvoices(session.organization.id, ids);
  return new Response(factorCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="factoring-${todayIn(session.timezone)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
