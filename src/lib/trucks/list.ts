// The trucks list: tabs, search, sort and filters, shared by /trucks and its CSV export. Pure.
import type { FleetPickOption } from "@/lib/fleet/options";
import type { FilterDef } from "@/lib/grid/types";
import { statusTabs, type ListSpec } from "@/lib/masterdata/list";
import { OWNERSHIP_OPTIONS, TRUCK_STATUSES } from "./model";

/**
 * A MAC address typed in any common form ("001a2b", "00-1a-2b", "1a2b3") as
 * the stored form looks for it: separators out, upper case, a colon between
 * pairs, in both ways the text can fall on the pairs ("1A:2B:3", "1:A2:B3").
 * Nothing for a query that is not hex digits with separators, or under 2 digits.
 */
export function macSearchTexts(query: string): string[] {
  const hex = query.replace(/[\s:.-]+/g, "").toUpperCase();
  if (hex.length < 2 || hex.length > 12 || !/^[0-9A-F]+$/.test(hex)) return [];
  const pairs = (s: string) => s.match(/.{1,2}/g)!.join(":");
  const even = pairs(hex);
  const odd = `${hex[0]}:${pairs(hex.slice(1))}`;
  return [...new Set([even, odd])].filter((t) => t !== query);
}

export const TRUCK_LIST: ListSpec = {
  source: "trucks",
  // ownership_option: the label of the room's own ownership name (0032), through the composite foreign key.
  select:
    "id, organization_id, unit_number, status, vin, make, model, year, plate_number, plate_state, ownership, ownership_option_id, vendor, odometer_mi, annual_inspection_expires_on, registration_expires_on, registration_no_expiry, external_vehicle_id, eld_mac_address, toll_device_number, notes, safety_notes, archived_at, created_at, updated_at, ownership_option:fleet_options!trucks_ownership_option_fk(label)",
  tabs: statusTabs(TRUCK_STATUSES),
  defaultTab: "active",
  search: ["unit_number", "vin", "plate_number", "make", "model", "vendor", "eld_mac_address", "toll_device_number"],
  searchAlso: { eld_mac_address: macSearchTexts },
  sort: {
    unit: "unit_number",
    status: "status",
    year: "year",
    make: "make",
    odometer: "odometer_mi",
    inspection: "annual_inspection_expires_on",
    registration: "registration_expires_on",
  },
  defaultSort: { key: "unit", dir: "asc" },
  filters: { ownership: { column: "ownership", optionColumn: "ownership_option_id" } },
};

/**
 * The room's own names (0032) as filter options after the presets: their ids,
 * which the list plan reads in ownership_option_id. An archived name stays
 * a filter option while units keep it, after the live ones.
 */
export function ownOptions(presets: readonly { value: string; label: string }[], own: readonly FleetPickOption[]): { value: string; label: string }[] {
  return [...presets.map((o) => ({ ...o })), ...own.map((o) => ({ value: o.id, label: o.archived ? `${o.label} (archived)` : o.label }))];
}

/** The filters of /trucks and its export with the room's own ownership names. */
export function truckFilters(ownership: readonly FleetPickOption[]): FilterDef[] {
  return [{ key: "ownership", label: "Ownership", type: "enum", options: ownOptions(OWNERSHIP_OPTIONS, ownership) }];
}

/** The filters without the room's own names (tests, and callers that have none). */
export const TRUCK_FILTERS: FilterDef[] = truckFilters([]);
