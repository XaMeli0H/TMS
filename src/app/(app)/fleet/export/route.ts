import { fleetColumns } from "@/components/fleet/fleet-columns";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { FLEET_BOARD_LIST } from "@/lib/fleet/board";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { FleetBoardRow } from "@/types/database";

/** CSV of the fleet board with the same URL state as /fleet; the columns follow the session's rights on drivers and trailers. */
export async function GET(request: Request) {
  const session = await requireModule("trucks", "view");
  const columns = fleetColumns({ drivers: hasModuleAccess(session, "drivers"), trailers: hasModuleAccess(session, "trailers") });
  // The trailers tab is not a board query (the page shows the loose trailers); a link with it exports the board's all tab.
  const spec = { ...FLEET_BOARD_LIST, tabs: { ...FLEET_BOARD_LIST.tabs, trailers: FLEET_BOARD_LIST.tabs.all } };
  return csvExportResponse<FleetBoardRow>({ module: "trucks", spec, filters: [], tableKey: "fleet", columns, filename: "fleet", request });
}
