import { historyColumns } from "@/components/fleet/fleet-columns";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { historyFiltersFor, historyListFor } from "@/lib/fleet/board";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { FleetAssignmentHistoryRow } from "@/types/database";

/** CSV of the assignment history with the same URL state as /fleet/history. */
export async function GET(request: Request) {
  const session = await requireModule("trucks", "view");
  const rights = { drivers: hasModuleAccess(session, "drivers"), trailers: hasModuleAccess(session, "trailers") };
  return csvExportResponse<FleetAssignmentHistoryRow>({
    module: "trucks",
    spec: historyListFor(rights),
    filters: historyFiltersFor(rights),
    tableKey: "fleet-history",
    columns: historyColumns(session.displayTimezone, rights),
    filename: "assignment-history",
    request,
  });
}
