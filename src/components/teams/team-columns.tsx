import type { ColumnDef } from "@/lib/grid/types";
import type { TeamListRow } from "@/types/database";
import { memberReferenceName } from "@/lib/masterdata/references";

/** Columns of /drivers/teams and its export; sortable keys match TEAM_LIST.sort. */
export const teamColumns: ColumnDef<TeamListRow>[] = [
  { key: "name", header: "Name", width: 220, sortable: true, hideable: false, cell: (t) => <span className="font-semibold">{t.name}</span>, csv: (t) => t.name },
  { key: "manager", header: "Manager", width: 200, cell: (t) => memberReferenceName(t.manager_member_id, t.manager_name) ?? <span className="text-muted">—</span>, csv: (t) => memberReferenceName(t.manager_member_id, t.manager_name) ?? "" },
  { key: "drivers", header: "Drivers", width: 90, align: "right", cell: (t) => t.driver_count, csv: (t) => String(t.driver_count) },
];
