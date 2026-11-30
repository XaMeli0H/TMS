import { trailerColumns } from "@/components/trailers/trailer-columns";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { roomFleetPickOptions } from "@/lib/fleet/queries";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { ListContext } from "@/lib/masterdata/list";
import { TRAILER_LIST, trailerFilters } from "@/lib/trailers/list";
import type { TrailerListRow } from "@/types/database";

/** CSV of the trailers list with the same URL state, filters (the room's own names, its yards) and columns (Home yard with Places view) as /trailers. */
export async function GET(request: Request) {
  const session = await requireModule("trailers", "view");
  const filters = trailerFilters(await roomFleetPickOptions(session.organization.id));
  const columns = (c: ListContext) => trailerColumns(c, { homeYard: hasModuleAccess(session, "places") });
  return csvExportResponse<TrailerListRow>({ module: "trailers", spec: TRAILER_LIST, filters, tableKey: "trailers", columns, filename: "trailers", request });
}
