import { expirationColumns } from "@/components/safety/expiration-columns";
import { errorCode } from "@/lib/actions/action-error";
import { requireModule } from "@/lib/auth/guards";
import { errorMessage } from "@/lib/errors/messages";
import { todayIn } from "@/lib/format/datetime";
import { toCsv } from "@/lib/grid/csv";
import { applyColumnPrefs, loadTablePrefs } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import { EXPIRATIONS_SCHEMA } from "@/lib/safety/expirations";
import { listExpirations } from "@/lib/safety/queries";
import type { ExpirationRow } from "@/types/database";

/** CSV of the expirations list with the same tab, filters, search and sort as /safety (every page), in the user's visible columns. */
export async function GET(request: Request) {
  const session = await requireModule("safety", "view");
  const url = new URL(request.url);
  const state = parseGridState(Object.fromEntries(url.searchParams), EXPIRATIONS_SCHEMA);
  const today = todayIn(session.timezone);
  let rows: ExpirationRow[];
  try {
    rows = (await listExpirations(session.organization.id, state, today, "all")).rows;
  } catch (e) {
    const code = errorCode(e);
    if (code !== "too_many_rows") throw e;
    return new Response(errorMessage(code), { status: 413, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  const columns = applyColumnPrefs(expirationColumns({ today, tz: session.timezone }), await loadTablePrefs("safety-expirations"));
  return new Response(toCsv(columns, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="expirations-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
