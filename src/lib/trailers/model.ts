// Trailers (spec 5.6 "Парк"): statuses, equipment types and the table description.
// Pure: imported by client forms and the seed script.
import type { FieldLabels } from "@/lib/audit/feed";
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
  { value: "step_deck", label: "Step deck" },
  { value: "other", label: "Other" },
] as const satisfies readonly { value: string; label: string }[];

/** A built-in trailer type. */
export type EquipmentTypePreset = (typeof EQUIPMENT_TYPES)[number]["value"];
/** The column's values: a preset, or "custom" with the room's own type in equipment_type_option_id (0032). */
export type EquipmentType = EquipmentTypePreset | "custom";

export const TRAILERS_TABLE: EntityTable = {
  table: "trailers",
  entityType: "trailer",
  constraints: { trailers_unit_number_active_key: "unit_number", trailers_vin_active_key: "vin" },
};

type FieldLabel = FieldLabels[string];

/** Field labels, shared by the form, the detail panel and the change history: one per column, a wrong name fails to compile. */
export const TRAILER_FIELDS = {
  unit_number: { label: "Unit number" },
  status: { label: "Status", options: TRAILER_STATUSES },
  // A room's own type and ownership name (0032) are told by the option ids: the history names them by their labels.
  equipment_type: { label: "Type", options: EQUIPMENT_TYPES, optionKey: "equipment_type_option_id" },
  equipment_type_option_id: { label: "Type", ref: "fleet_option" },
  vin: { label: "VIN" },
  make: { label: "Make" },
  year: { label: "Year" },
  plate_number: { label: "Plate number" },
  plate_state: { label: "Plate state" },
  ownership: { label: "Ownership", options: OWNERSHIP_OPTIONS, optionKey: "ownership_option_id" },
  ownership_option_id: { label: "Ownership", ref: "fleet_option" },
  vendor: { label: "Vendor" },
  length_ft: { label: "Length" },
  annual_inspection_expires_on: { label: "Inspection expires" },
  registration_expires_on: { label: "Registration expires" },
  registration_no_expiry: { label: "No expiration date" },
  notes: { label: "Notes" },
  home_place_id: { label: "Home yard", ref: "place" },
} satisfies Record<keyof Omit<Trailer, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;

/**
 * A trailer's home yard (0041) by name, marked " (archived)" or " (not a yard)" when the place was
 * archived, or stopped being a yard, after it was chosen: the list, its CSV and the form say the same.
 */
export function homeYardText(place: { name: string; zone_kind: string | null; archived_at: string | null }): string {
  const mark = place.archived_at !== null ? " (archived)" : place.zone_kind !== "yard" ? " (not a yard)" : "";
  return `${place.name}${mark}`;
}

/** "Dry van", or the room's own type of a custom one ("—" when the name cannot be read). */
export function equipmentTypeText(v: string, optionLabel?: string | null): string {
  if (v === "custom") return optionLabel ?? "—";
  return EQUIPMENT_TYPES.find((o) => o.value === v)?.label ?? v;
}
