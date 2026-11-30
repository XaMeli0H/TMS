// The drivers list: tabs, search, sort and filter columns, shared by /drivers
// and its CSV export. The filter options (types and the room's teams) come from
// driverFilters() in filters.ts, which reads the database. Pure.
import { statusTabs, type ListSpec } from "@/lib/masterdata/list";
import { DRIVER_STATUSES } from "./model";

/** The columns of the driver_list view the screen reads (drivers' own columns, the joined names, then the current truck and trailer). */
export const DRIVER_LIST_COLUMNS =
  "id, organization_id, driver_number, first_name, last_name, status, driver_type, phone, email, team_id, fleet_manager_member_id, user_id, cdl_number, cdl_state, cdl_expires_on, medical_card_expires_on, hired_on, terminated_on, home_city, home_state, external_driver_id, notes, archived_at, created_at, updated_at, team_name, fleet_manager_name, truck_id, truck_unit, truck_since, trailer_id, trailer_unit, trailer_since";

export const DRIVER_LIST: ListSpec = {
  source: "driver_list",
  select: DRIVER_LIST_COLUMNS,
  tabs: statusTabs(DRIVER_STATUSES),
  defaultTab: "active",
  search: ["first_name", "last_name", "driver_number", "phone", "email", "cdl_number"],
  sort: {
    name: "last_name",
    number: "driver_number",
    status: "status",
    team: "team_name",
    cdl: "cdl_expires_on",
    medical: "medical_card_expires_on",
    truck: "truck_unit",
    trailer: "trailer_unit",
  },
  defaultSort: { key: "name", dir: "asc" },
  filters: { driver_type: { column: "driver_type" }, team: { column: "team_id" }, dispatcher: { column: "fleet_manager_member_id" } },
};
