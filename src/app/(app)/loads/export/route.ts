import { etaExtension } from "@/components/loads/eta-column";
import { loadColumns } from "@/components/loads/load-columns";
import { requireModule } from "@/lib/auth/guards";
import { gridEstimates } from "@/lib/dispatch/live-queries";
import { LOAD_LIST } from "@/lib/loads/list";
import { loadFilters } from "@/lib/loads/queries";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { LoadListRow } from "@/types/database";

/** CSV of the loads list (with the ETA buffer column) with the same URL state as /loads (tab, filters, search, sort; every page) of the active room. */
export async function GET(request: Request) {
  const s = await requireModule("loads", "view");
  return csvExportResponse<LoadListRow>({
    module: "loads",
    spec: LOAD_LIST,
    filters: await loadFilters(s.organization.id),
    tableKey: "loads",
    columns: loadColumns(),
    // The ETA buffer of the exported active loads, as on the screen.
    columnsForRows: async (rows, prefs) => loadColumns([etaExtension(await gridEstimates(s.organization.id, rows, new Date(), prefs))]),
    filename: "loads",
    request,
  });
}
