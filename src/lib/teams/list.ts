// The teams list (/drivers/teams) and its CSV export. Pure.
import type { ListSpec } from "@/lib/masterdata/list";

export const TEAM_LIST: ListSpec = {
  source: "team_list",
  select: "id, organization_id, name, manager_member_id, archived_at, created_at, updated_at, manager_name, driver_count",
  tabs: { all: { label: "All", archived: false }, archived: { label: "Archived", archived: true } },
  defaultTab: "all",
  search: ["name"],
  sort: { name: "name" },
  defaultSort: { key: "name", dir: "asc" },
  filters: {},
};
