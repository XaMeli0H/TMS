// The trailers list: tabs, search, sort and filters, shared by /trailers and its CSV export. Pure.
import type { FilterDef } from "@/lib/grid/types";
import { statusTabs, type ListSpec } from "@/lib/masterdata/list";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import { EQUIPMENT_TYPES, TRAILER_STATUSES } from "./model";

export const TRAILER_LIST: ListSpec = {
  source: "trailers",
  select:
    "id, organization_id, unit_number, status, equipment_type, vin, make, year, plate_number, plate_state, ownership, vendor, length_ft, annual_inspection_expires_on, registration_expires_on, notes, archived_at, created_at, updated_at",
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
  filters: { equipment_type: { column: "equipment_type" }, ownership: { column: "ownership" } },
};

export const TRAILER_FILTERS: FilterDef[] = [
  { key: "equipment_type", label: "Type", type: "enum", options: EQUIPMENT_TYPES.map((o) => ({ ...o })) },
  { key: "ownership", label: "Ownership", type: "enum", options: OWNERSHIP_OPTIONS.map((o) => ({ ...o })) },
];
