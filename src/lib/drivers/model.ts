// Drivers (spec 5.6 "Парк"): statuses, driver types and the table description.
// Pure: imported by client forms and the seed script.
import type { StatusOption } from "@/lib/masterdata/list";
import type { EntityTable } from "@/lib/masterdata/types";
import type { Driver } from "@/types/database";

/** In tab order; the first is the default tab. */
export const DRIVER_STATUSES = [
  { value: "active", label: "Active", tone: "ok" },
  { value: "pre_hire", label: "Pre-hire", tone: "blue" },
  { value: "lead", label: "Lead", tone: "teal" },
  { value: "suspended", label: "Suspended", tone: "warn" },
  { value: "terminated", label: "Terminated", tone: "idle" },
] as const satisfies readonly StatusOption<"active" | "pre_hire" | "lead" | "suspended" | "terminated">[];

export type DriverStatus = (typeof DRIVER_STATUSES)[number]["value"];

export const DRIVER_TYPES = [
  { value: "company", label: "Company" },
  { value: "owner_operator", label: "Owner-operator" },
] as const satisfies readonly { value: "company" | "owner_operator"; label: string }[];

export type DriverType = (typeof DRIVER_TYPES)[number]["value"];

export const DRIVERS_TABLE: EntityTable = {
  table: "drivers",
  entityType: "driver",
  constraints: {
    drivers_driver_number_active_key: "driver_number",
    drivers_team_fk: "team_id",
    drivers_fleet_manager_fk: "fleet_manager_member_id",
    drivers_external_driver_id_active_key: "external_driver_id",
    drivers_terminated_on_required: "terminated_on",
    drivers_terminated_after_hire: "terminated_on",
  },
};

type FieldLabel = { label: string; options?: readonly { value: string; label: string }[] };

/** Field labels, shared by the form, the detail panel and the change history: one per column a person edits; a wrong name fails to compile. */
export const DRIVER_FIELDS = {
  driver_number: { label: "Driver number" },
  first_name: { label: "First name" },
  last_name: { label: "Last name" },
  status: { label: "Status", options: DRIVER_STATUSES },
  driver_type: { label: "Type", options: DRIVER_TYPES },
  phone: { label: "Phone" },
  email: { label: "Email" },
  team_id: { label: "Team" },
  fleet_manager_member_id: { label: "Fleet manager" },
  cdl_number: { label: "CDL number" },
  cdl_state: { label: "CDL state" },
  cdl_expires_on: { label: "CDL expires" },
  medical_card_expires_on: { label: "Medical card expires" },
  hired_on: { label: "Hired" },
  terminated_on: { label: "Terminated" },
  home_city: { label: "Home city" },
  home_state: { label: "Home state" },
  external_driver_id: { label: "Telematics driver ID" },
  notes: { label: "Notes" },
} satisfies Record<keyof Omit<Driver, "id" | "organization_id" | "user_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;

export const driverTypeText = (v: string) => DRIVER_TYPES.find((o) => o.value === v)?.label ?? v;

/** "Ray Okafor". */
export const driverName = (d: Pick<Driver, "first_name" | "last_name">) => `${d.first_name} ${d.last_name}`;
