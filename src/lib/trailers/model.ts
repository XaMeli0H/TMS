// Trailers (spec 5.6 "Парк"): statuses, equipment types and the table description.
// Pure: imported by client forms and the seed script.
import type { StatusOption } from "@/lib/masterdata/list";
import type { EntityTable } from "@/lib/masterdata/types";
import { OWNERSHIP_OPTIONS } from "@/lib/trucks/model";
import type { Trailer } from "@/types/database";

/** In tab order; the first is the default tab. Same tones as the truck statuses. */
export const TRAILER_STATUSES = [
  { value: "active", label: "Active", tone: "ok" },
  { value: "needs_repair", label: "Needs repair", tone: "warn" },
  { value: "out_of_service", label: "Out of service", tone: "bad" },
  { value: "for_sale", label: "For sale", tone: "teal" },
  { value: "inactive", label: "Inactive", tone: "idle" },
] as const satisfies readonly StatusOption[];

export type TrailerStatus = (typeof TRAILER_STATUSES)[number]["value"];

export const EQUIPMENT_TYPES = [
  { value: "dry_van", label: "Dry van" },
  { value: "reefer", label: "Reefer" },
  { value: "flatbed", label: "Flatbed" },
  { value: "other", label: "Other" },
] as const satisfies readonly { value: string; label: string }[];

export type EquipmentType = (typeof EQUIPMENT_TYPES)[number]["value"];

export const TRAILERS_TABLE: EntityTable = {
  table: "trailers",
  entityType: "trailer",
  constraints: { trailers_unit_number_active_key: "unit_number", trailers_vin_active_key: "vin" },
};

type FieldLabel = { label: string; options?: readonly { value: string; label: string }[] };

/** Field labels, shared by the form, the detail panel and the change history: one per column, a wrong name fails to compile. */
export const TRAILER_FIELDS = {
  unit_number: { label: "Unit number" },
  status: { label: "Status", options: TRAILER_STATUSES },
  equipment_type: { label: "Type", options: EQUIPMENT_TYPES },
  vin: { label: "VIN" },
  make: { label: "Make" },
  year: { label: "Year" },
  plate_number: { label: "Plate number" },
  plate_state: { label: "Plate state" },
  ownership: { label: "Ownership", options: OWNERSHIP_OPTIONS },
  vendor: { label: "Vendor" },
  length_ft: { label: "Length" },
  annual_inspection_expires_on: { label: "Inspection expires" },
  registration_expires_on: { label: "Registration expires" },
  notes: { label: "Notes" },
} satisfies Record<keyof Omit<Trailer, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;

export const equipmentTypeText = (v: string) => EQUIPMENT_TYPES.find((o) => o.value === v)?.label ?? v;
