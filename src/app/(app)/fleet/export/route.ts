import { fleetColumns } from "@/components/fleet/fleet-columns";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { FLEET_BOARD_LIST } from "@/lib/fleet/board";
import { tagFilterDef, tagsText } from "@/lib/fleet/tags";
import { csvExportResponse } from "@/lib/masterdata/export";
import { createClient } from "@/lib/supabase/server";
import type { FleetBoardRow } from "@/types/database";

/** CSV of the fleet board with the same URL state as /fleet; the columns follow the session's rights on drivers and trailers. */
export async function GET(request: Request) {
  const session = await requireModule("trucks", "view");
  const columns = [
    ...fleetColumns({ drivers: hasModuleAccess(session, "drivers"), trailers: hasModuleAccess(session, "trailers") }),
    { key: "tags", header: "Tags", cell: (r: FleetBoardRow) => tagsText(r.tags), csv: (r: FleetBoardRow) => tagsText(r.tags) },
  ];
  // The room's live tags name the values a link's f.tag may carry; any other id is dropped, as on the page.
  const supabase = await createClient();
  const { data: tags, error } = await supabase.from("truck_tags").select("id, name").eq("organization_id", session.organization.id).is("archived_at", null).order("name").order("id").limit(1000);
  if (error) throw error;
  // The trailers tab is not a board query (the page shows the loose trailers); a link with it exports the board's all tab.
  const spec = { ...FLEET_BOARD_LIST, tabs: { ...FLEET_BOARD_LIST.tabs, trailers: FLEET_BOARD_LIST.tabs.all } };
  return csvExportResponse<FleetBoardRow>({ module: "trucks", spec, filters: [tagFilterDef(tags ?? [])], tableKey: "fleet", columns, filename: "fleet", request });
}
