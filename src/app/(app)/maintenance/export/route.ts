import { requireModule } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { repairOrdersCsv } from "@/lib/maintenance/csv";
import { getRepairOrdersForExport } from "@/lib/maintenance/queries";
import { parseMaintenanceState } from "@/lib/maintenance/screen";

/**
 * CSV of a tab of /maintenance with its search and filters (every page), of
 * the active room: number, unit, problem, kind, urgency, state, days, vendor,
 * costs and the vendor's invoice.
 */
export async function GET(request: Request) {
  const session = await requireModule("maintenance", "view");
  const state = parseMaintenanceState(Object.fromEntries(new URL(request.url).searchParams));
  const today = todayIn(session.timezone);
  const rows = await getRepairOrdersForExport(session.organization.id, state);
  return new Response(repairOrdersCsv(rows, today), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="repair-orders-${state.tab}-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
