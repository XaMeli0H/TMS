// Trucks (spec 5.6 "Парк"): statuses, ownership and the table description.
// Pure: imported by client forms and the seed script.
import type { FieldLabels } from "@/lib/audit/feed";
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

/** A built-in ownership. */
export type OwnershipPreset = (typeof OWNERSHIP_OPTIONS)[number]["value"];
/** The column's values: a preset, or "custom" with the room's own name in ownership_option_id (0032). */
export type Ownership = OwnershipPreset | "custom";

export const TRUCKS_TABLE: EntityTable = {
  table: "trucks",
  entityType: "truck",
  constraints: {
    trucks_unit_number_active_key: "unit_number",
    trucks_external_vehicle_id_active_key: "external_vehicle_id",
    trucks_vin_active_key: "vin",
    // 0032: one ELD and one toll device per live truck of the room.
    trucks_eld_mac_address_active_key: "eld_mac_address",
    trucks_toll_device_number_active_key: "toll_device_number",
  },
};

type FieldLabel = FieldLabels[string];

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
  // A room's own name (0032) is told by ownership_option_id: the history names it by its label.
  ownership: { label: "Ownership", options: OWNERSHIP_OPTIONS, optionKey: "ownership_option_id" },
  ownership_option_id: { label: "Ownership", ref: "fleet_option" },
  vendor: { label: "Vendor" },
  odometer_mi: { label: "Odometer" },
  annual_inspection_expires_on: { label: "Inspection expires" },
  registration_expires_on: { label: "Registration expires" },
  registration_no_expiry: { label: "No expiration date" },
  external_vehicle_id: { label: "Telematics vehicle ID" },
  eld_mac_address: { label: "ELD MAC address" },
  toll_device_number: { label: "Toll device number" },
  notes: { label: "Notes" },
  safety_notes: { label: "Safety notes" },
} satisfies Record<keyof Omit<Truck, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;

/** "Owned", or the room's own name of a custom ownership ("—" when the name cannot be read). */
export function ownershipText(value: string, optionLabel: string | null | undefined): string {
  if (value === "custom") return optionLabel ?? "—";
  return OWNERSHIP_OPTIONS.find((o) => o.value === value)?.label ?? value;
}
