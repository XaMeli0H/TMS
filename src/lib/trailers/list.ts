// The trailers list: tabs, search, sort and filters, shared by /trailers and its CSV export. Pure.
import type { FleetPickOption } from "@/lib/fleet/options";
import type { FilterDef } from "@/lib/grid/types";
import { statusTabs, type ListSpec } from "@/lib/masterdata/list";
import { ownOptions } from "@/lib/trucks/list";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import { EQUIPMENT_TYPES, TRAILER_STATUSES } from "./model";

export const TRAILER_LIST: ListSpec = {
  source: "trailers",
  // The labels of the room's own type and ownership name (0032), and the home yard's name, kind and
  // archive (0041; null for a reader without Places view), through the composite foreign keys.
  select:
    "id, organization_id, unit_number, status, equipment_type, equipment_type_option_id, vin, make, year, plate_number, plate_state, ownership, ownership_option_id, vendor, length_ft, annual_inspection_expires_on, registration_expires_on, registration_no_expiry, notes, archived_at, created_at, updated_at, equipment_type_option:fleet_options!trailers_equipment_type_option_fk(label), ownership_option:fleet_options!trailers_ownership_option_fk(label), home_place_id, home_place:places!trailers_home_place_fk(name, zone_kind, archived_at)",
  tabs: statusTabs(TRAILER_STATUSES),
  defaultTab: "active",
  search: ["unit_number", "vin", "plate_number", "make", "vendor"],
  sort: {
    unit: "unit_number",
    status: "status",
    type: "equipment_type",
    year: "year",
    inspection: "annual_inspection_expires_on",
    registration: "registration_expires_on",
  },
  defaultSort: { key: "unit", dir: "asc" },
  filters: {
    equipment_type: { column: "equipment_type", optionColumn: "equipment_type_option_id" },
    ownership: { column: "ownership", optionColumn: "ownership_option_id" },
    home_yard: { column: "home_place_id" },
  },
};

/**
 * The filters of /trailers and its export with the room's own types and ownership names (0032)
 * and, when the reader sees any (Places view), the room's live yards as Home yard (0041).
 */
export function trailerFilters(own: { trailerTypes: readonly FleetPickOption[]; ownership: readonly FleetPickOption[]; yards?: readonly FleetPickOption[] }): FilterDef[] {
  const yards = own.yards ?? [];
  return [
    { key: "equipment_type", label: "Type", type: "enum", options: ownOptions(EQUIPMENT_TYPES, own.trailerTypes) },
    { key: "ownership", label: "Ownership", type: "enum", options: ownOptions(OWNERSHIP_OPTIONS, own.ownership) },
    ...(yards.length > 0 ? [{ key: "home_yard", label: "Home yard", type: "enum" as const, options: yards.map((y) => ({ value: y.id, label: y.label })) }] : []),
  ];
}

/** The filters without the room's own names. */
export const TRAILER_FILTERS: FilterDef[] = trailerFilters({ trailerTypes: [], ownership: [] });
