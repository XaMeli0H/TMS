// The trucks list: tabs, search, sort and filters, shared by /trucks and its CSV export. Pure.
import type { FilterDef } from "@/lib/grid/types";
import { statusTabs, type ListSpec } from "@/lib/masterdata/list";
import { OWNERSHIP_OPTIONS, TRUCK_STATUSES } from "./model";

export const TRUCK_LIST: ListSpec = {
  source: "trucks",
  select:
    "id, organization_id, unit_number, status, vin, make, model, year, plate_number, plate_state, ownership, vendor, odometer_mi, annual_inspection_expires_on, registration_expires_on, external_vehicle_id, notes, archived_at, created_at, updated_at",
  tabs: statusTabs(TRUCK_STATUSES),
  defaultTab: "active",
  search: ["unit_number", "vin", "plate_number", "make", "model", "vendor"],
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
  filters: { ownership: { column: "ownership" } },
};

export const TRUCK_FILTERS: FilterDef[] = [{ key: "ownership", label: "Ownership", type: "enum", options: OWNERSHIP_OPTIONS.map((o) => ({ ...o })) }];
