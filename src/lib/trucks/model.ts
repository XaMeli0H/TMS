// Trucks (spec 5.6 "Парк"): statuses, ownership and the table description.
// Pure: imported by client forms and the seed script.
import type { StatusOption } from "@/lib/masterdata/list";
import type { Truck } from "@/types/database";
import type { EntityTable } from "@/lib/masterdata/types";

/** In tab order; the first is the default tab. */
export const TRUCK_STATUSES = [
  { value: "active", label: "Active", tone: "ok" },
  { value: "needs_repair", label: "Needs repair", tone: "warn" },
  { value: "out_of_service", label: "Out of service", tone: "bad" },
  { value: "on_hold", label: "On hold", tone: "blue" },
  { value: "for_sale", label: "For sale", tone: "teal" },
  { value: "inactive", label: "Inactive", tone: "idle" },
] as const satisfies readonly StatusOption[];

export type TruckStatus = (typeof TRUCK_STATUSES)[number]["value"];

export const OWNERSHIP_OPTIONS = [
  { value: "owned", label: "Owned" },
  { value: "financed", label: "Financed" },
  { value: "operating_lease", label: "Operating lease" },
  { value: "trip_lease", label: "Trip lease" },
  { value: "owner_operator", label: "Owner-operator" },
] as const satisfies readonly { value: string; label: string }[];

export type Ownership = (typeof OWNERSHIP_OPTIONS)[number]["value"];

export const TRUCKS_TABLE: EntityTable = {
  table: "trucks",
  entityType: "truck",
  constraints: { trucks_unit_number_active_key: "unit_number", trucks_external_vehicle_id_active_key: "external_vehicle_id", trucks_vin_active_key: "vin" },
};

type FieldLabel = { label: string; options?: readonly { value: string; label: string }[] };

/** Field labels, shared by the form, the detail panel and the change history: one per column, a wrong name fails to compile. */
export const TRUCK_FIELDS = {
  unit_number: { label: "Unit number" },
  status: { label: "Status", options: TRUCK_STATUSES },
  vin: { label: "VIN" },
  make: { label: "Make" },
  model: { label: "Model" },
  year: { label: "Year" },
  plate_number: { label: "Plate number" },
  plate_state: { label: "Plate state" },
  ownership: { label: "Ownership", options: OWNERSHIP_OPTIONS },
  vendor: { label: "Vendor" },
  odometer_mi: { label: "Odometer" },
  annual_inspection_expires_on: { label: "Inspection expires" },
  registration_expires_on: { label: "Registration expires" },
  external_vehicle_id: { label: "Telematics vehicle ID" },
  notes: { label: "Notes" },
} satisfies Record<keyof Omit<Truck, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;
