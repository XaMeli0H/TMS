// The places list: tabs, search, sort and the parking filter, shared by /places and its CSV export. Pure.
import type { FilterDef } from "@/lib/grid/types";
import type { ListSpec } from "@/lib/masterdata/list";
import { ZONE_KINDS } from "@/lib/zones/model";
import { OVERNIGHT_PARKING } from "./model";

export const PLACE_LIST: ListSpec = {
  source: "places",
  select:
    "id, organization_id, name, address_line1, city, state, zip, lat, lng, timezone, geofence_radius_m, is_banned, overnight_parking, zone_kind, tags, notes, archived_at, created_at, updated_at",
  // Places have no status: All is the natural first view; the other tabs are worklists.
  tabs: {
    all: { label: "All", archived: false },
    zones: { label: "Zones", archived: false, in: { zone_kind: ["yard", "shop", "restricted"] } },
    missing_coordinates: { label: "Missing coordinates", archived: false, isNull: ["lat"] },
    banned: { label: "Banned", archived: false, eq: { is_banned: true } },
    archived: { label: "Archived", archived: true },
  },
  defaultTab: "all",
  search: ["name", "address_line1", "city", "zip"],
  sort: {
    name: "name",
    city: "city",
    state: "state",
  },
  defaultSort: { key: "name", dir: "asc" },
  filters: { parking: { column: "overnight_parking" }, zone: { column: "zone_kind" } },
};

export const PLACE_FILTERS: FilterDef[] = [
  { key: "parking", label: "Overnight parking", type: "enum", options: OVERNIGHT_PARKING.map((o) => ({ ...o })) },
  { key: "zone", label: "Zone", type: "enum", options: ZONE_KINDS.map((k) => ({ ...k })) },
];
