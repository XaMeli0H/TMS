import { truckColumns } from "@/components/trucks/truck-columns";
import { csvExportResponse } from "@/lib/masterdata/export";
import { TRUCK_FILTERS, TRUCK_LIST } from "@/lib/trucks/list";
import type { Truck } from "@/types/database";

/** CSV of the trucks list with the same URL state as /trucks. */
export async function GET(request: Request) {
  return csvExportResponse<Truck>({ module: "trucks", spec: TRUCK_LIST, filters: TRUCK_FILTERS, tableKey: "trucks", columns: truckColumns, filename: "trucks", request });
}
