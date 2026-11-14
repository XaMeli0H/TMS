import { driverColumns } from "@/components/drivers/driver-columns";
import { requireModule } from "@/lib/auth/guards";
import { driverFilters } from "@/lib/drivers/filters";
import { DRIVER_LIST } from "@/lib/drivers/list";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { DriverListRow } from "@/types/database";

/** CSV of the drivers list with the same URL state (and the same team options) as /drivers. */
export async function GET(request: Request) {
  const session = await requireModule("drivers", "view");
  const filters = await driverFilters(session.organization.id);
  return csvExportResponse<DriverListRow>({ module: "drivers", spec: DRIVER_LIST, filters, tableKey: "drivers", columns: driverColumns, filename: "drivers", request });
}
