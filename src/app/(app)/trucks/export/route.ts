import { truckColumns } from "@/components/trucks/truck-columns";
import { requireModule } from "@/lib/auth/guards";
import { fleetPickOptions } from "@/lib/fleet/queries";
import { csvExportResponse } from "@/lib/masterdata/export";
import { TRUCK_LIST, truckFilters } from "@/lib/trucks/list";
import type { TruckListRow } from "@/types/database";

/** CSV of the trucks list with the same URL state (and the room's own ownership names) as /trucks. */
export async function GET(request: Request) {
  const session = await requireModule("trucks", "view");
  const filters = truckFilters(await fleetPickOptions(session.organization.id, "ownership"));
  return csvExportResponse<TruckListRow>({ module: "trucks", spec: TRUCK_LIST, filters, tableKey: "trucks", columns: truckColumns, filename: "trucks", request });
}
