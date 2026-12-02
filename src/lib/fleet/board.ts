// The Fleet board (feedback item 9): list specs of the three views of migration 0040
// (fleet_board, fleet_unattached_trailers, fleet_assignment_history), the text of a
// truck's tasks and the phone number's look. Pure, shared by the pages and the CSV exports.
import type { FilterDef, GridState } from "@/lib/grid/types";
import type { ListSpec } from "@/lib/masterdata/list";
import type { FleetBoardRow, FleetPaperKind, FleetUnattachedTrailerRow } from "@/types/database";

/** The views are read by their columns: the list plan names them, never `*`. */
const BOARD_COLUMNS =
  "id, organization_id, unit_number, plate_number, plate_state, status, ownership, ownership_label, vendor, notes, safety_notes, archived_at, has_driver, is_owner_operator, driver_id, driver_name, driver_phone, driver_type, trailer_id, trailer_unit, trailer_plate, trailer_equipment_type, trailer_type_label, trailer_ownership, trailer_ownership_label, open_repairs, papers_due, board_hidden, board_hidden_by_hand, board_position";

/**
 * One row per live truck. The tabs are equalities on two columns the view computes:
 * has_driver (an open truck assignment) and is_owner_operator (the truck's ownership
 * or its driver's type is owner-operator).
 */
export const FLEET_BOARD_LIST: ListSpec = {
  source: "fleet_board",
  select: BOARD_COLUMNS,
  tabs: {
    all: { label: "All", archived: false, eq: { board_hidden: false } },
    with_driver: { label: "With driver", archived: false, eq: { has_driver: true, board_hidden: false } },
    no_driver: { label: "No driver", archived: false, eq: { has_driver: false, board_hidden: false } },
    owner_operators: { label: "Owner-operators", archived: false, eq: { is_owner_operator: true, board_hidden: false } },
    hidden: { label: "Hidden", archived: false, eq: { board_hidden: true } },
    // Not a board query: the page shows FLEET_TRAILERS_LIST for this tab.
    trailers: { label: "Trailers not on a truck", archived: false },
  },
  defaultTab: "all",
  search: ["unit_number", "plate_number", "vendor", "driver_name", "driver_phone", "trailer_unit"],
  searchPlaceholder: "Search fleet",
  searchHint: "Search by unit, plate, vendor, driver, phone or trailer. Press Enter to search.",
  sort: { order: "board_position", truck: "unit_number", status: "status", ownership: "ownership", owner: "vendor", driver: "driver_name", trailer: "trailer_unit" },
  nullsLast: { order: { thenBy: "unit_number" } },
  defaultSort: { key: "order", dir: "asc" },
  filters: {},
};

/** The board's own order (the room's positions, then unit): no column sort is asked for. */
export function isBoardOrder(state: GridState): boolean {
  return state.sort === null || state.sort.key === "order";
}

function hasFilters({ filters }: GridState): boolean {
  return Object.values(filters.enums).some((v) => v.length > 0) || Object.values(filters.texts).some((v) => v !== "") || Object.values(filters.dates).some((d) => d.from !== null || d.to !== null);
}

/**
 * The order arrows move a unit among the visible units of the whole room, so they make sense only on the
 * unfiltered "All" tab in board order: no other tab, search text or column filter.
 */
export function showsOrderControls(state: GridState): boolean {
  return isBoardOrder(state) && (state.tab === null || state.tab === "all") && state.q.trim() === "" && !hasFilters(state);
}

/** Rows of the "Trailers not on a truck" block; a longer list says how many more there are. */
export const TRAILERS_BLOCK_CAP = 200;

/** Live trailers not on a truck (no open assignment, or held by a driver without a truck), under the board. */
export const FLEET_TRAILERS_LIST: ListSpec = {
  source: "fleet_unattached_trailers",
  select: "id, organization_id, unit_number, status, plate_number, plate_state, equipment_type, type_label, ownership, ownership_label, driver_id, driver_name, archived_at, home_place_id, home_yard_name",
  tabs: { all: { label: "All", archived: false } },
  defaultTab: "all",
  search: [],
  sort: { unit: "unit_number" },
  defaultSort: { key: "unit", dir: "asc" },
  filters: {},
};

/** Every assignment period of a truck or trailer, newest first. */
export const FLEET_HISTORY_LIST: ListSpec = {
  source: "fleet_assignment_history",
  select: "id, organization_id, started_at, ended_at, asset_type, truck_id, trailer_id, unit_number, driver_id, driver_name, assigned_by_name, note, archived_at",
  tabs: { all: { label: "All", archived: false } },
  defaultTab: "all",
  search: ["unit_number", "driver_name"],
  searchPlaceholder: "Search history",
  searchHint: "Search by unit or driver. Press Enter to search.",
  sort: { started: "started_at", ended: "ended_at", unit: "unit_number", driver: "driver_name" },
  defaultSort: { key: "started", dir: "desc" },
  filters: { asset: { column: "asset_type" } },
};

export const FLEET_HISTORY_FILTERS: FilterDef[] = [
  { key: "asset", label: "Unit", type: "enum", options: [{ value: "truck", label: "Truck" }, { value: "trailer", label: "Trailer" }] },
];

const PAPER_LABELS: Record<FleetPaperKind, string> = {
  truck_inspection: "Truck inspection",
  truck_registration: "Truck registration",
  trailer_inspection: "Trailer inspection",
  trailer_registration: "Trailer registration",
  driver_cdl: "CDL",
  driver_medical: "Medical card",
};

/** "2 open repairs; Truck inspection, CDL": what needs doing on this row; "" when nothing. */
export function tasksText(row: Pick<FleetBoardRow, "open_repairs" | "papers_due">): string {
  const parts: string[] = [];
  if (row.open_repairs > 0) parts.push(`${row.open_repairs} open ${row.open_repairs === 1 ? "repair" : "repairs"}`);
  const papers = (row.papers_due ?? []).map((k) => PAPER_LABELS[k] ?? k);
  if (papers.length > 0) parts.push(papers.join(", "));
  return parts.join("; ");
}

/** What the session may open from the fleet pages: the driver and trailer columns, links and rows follow the module rights. */
export interface FleetRights {
  drivers: boolean;
  trailers: boolean;
}

/**
 * The history list for a session: without trailers view only the truck periods are read
 * (a trailer's unit and link would be dead), by an equality in the query.
 */
export function historyListFor(rights: FleetRights): ListSpec {
  if (rights.trailers) return FLEET_HISTORY_LIST;
  return { ...FLEET_HISTORY_LIST, tabs: { all: { label: "All", archived: false, eq: { asset_type: "truck" } } } };
}

/** The Unit filter of the history: the trailer choice only for a session that may see trailers. */
export function historyFiltersFor(rights: FleetRights): FilterDef[] {
  return rights.trailers ? FLEET_HISTORY_FILTERS : [];
}

const NO_YARD = "No home yard";

/**
 * The loose trailers grouped by home yard: yards by name, "No home yard" last, rows in input order.
 * A row with a yard id but no readable name (no Places view) joins "No home yard".
 */
export function trailerYardGroups(rows: readonly FleetUnattachedTrailerRow[]): { key: string; label: string; rows: FleetUnattachedTrailerRow[] }[] {
  const yards = new Map<string, { key: string; label: string; rows: FleetUnattachedTrailerRow[] }>();
  const none: FleetUnattachedTrailerRow[] = [];
  for (const row of rows) {
    if (!row.home_place_id || !row.home_yard_name) {
      none.push(row);
      continue;
    }
    const group = yards.get(row.home_place_id) ?? { key: row.home_place_id, label: row.home_yard_name, rows: [] };
    group.rows.push(row);
    yards.set(row.home_place_id, group);
  }
  const groups = [...yards.values()].sort((a, b) => a.label.localeCompare(b.label, "en-US"));
  if (none.length > 0) groups.push({ key: "none", label: NO_YARD, rows: none });
  return groups;
}
