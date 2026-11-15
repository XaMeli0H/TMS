import { teamColumns } from "@/components/teams/team-columns";
import { csvExportResponse } from "@/lib/masterdata/export";
import { TEAM_LIST } from "@/lib/teams/list";
import type { TeamListRow } from "@/types/database";

/** CSV of the teams list with the same URL state as /drivers/teams. */
export async function GET(request: Request) {
  return csvExportResponse<TeamListRow>({ module: "drivers", spec: TEAM_LIST, filters: [], tableKey: "teams", columns: teamColumns, filename: "teams", request });
}
