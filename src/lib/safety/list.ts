// The accidents list of /safety/accidents (Phase 7): tabs, search, sort and
// filters, shared by the screen and its CSV export. The driver filter's options
// (the room's drivers) come from accidentFilters() in queries.ts. Pure.
import type { ListSpec } from "@/lib/masterdata/list";
import { OPEN_ACCIDENT_STATUSES } from "./model";

/** The columns of accident_list the screen, the card and the export read. */
export const ACCIDENT_LIST_COLUMNS =
  "id, organization_id, occurred_at, driver_id, truck_id, trailer_id, load_id, city, state, description, severity, dot_recordable, injuries, fatalities, tow_away, citation_issued, preventable, damage_estimate_cents, status, status_changed_at, closed_at, closing_note, notes, archived_at, created_at, updated_at, driver_name, driver_number, truck_unit, trailer_unit, load_number";

export const ACCIDENT_LIST: ListSpec = {
  source: "accident_list",
  select: ACCIDENT_LIST_COLUMNS,
  tabs: {
    open: { label: "Open", archived: false, in: { status: OPEN_ACCIDENT_STATUSES } },
    closed: { label: "Closed", archived: false, eq: { status: "closed" } },
    all: { label: "All", archived: false },
    archived: { label: "Archived", archived: true },
  },
  defaultTab: "open",
  search: ["driver_name", "truck_unit", "trailer_unit", "load_number", "city", "description"],
  searchPlaceholder: "Search accidents",
  searchHint: "Search by driver, unit, load, city or description, then press Enter",
  sort: { date: "occurred_at", driver: "driver_name", severity: "severity", status: "status" },
  defaultSort: { key: "date", dir: "desc" },
  // `driver` lists the room's drivers (enum); `status` offers only the four open statuses (accidentFilters: closed cases are the Closed tab); `period` is the day of the accident in the room's zone (date).
  filters: { driver: { column: "driver_id" }, period: { column: "occurred_at" }, status: { column: "status" } },
};
