// Row types of the platform tables (migration 0001). Timestamps are ISO strings
// as PostgREST returns them.
import type { ModuleAccess, ModuleKey } from "@/lib/rights/modules";

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type ThemeChoice = "system" | "light" | "dark";

export type Organization = {
  id: string;
  name: string;
  /** IANA zone, default "America/Chicago". */
  timezone: string;
  /** "admin" is always enabled whether listed or not. */
  enabled_modules: ModuleKey[];
  settings: { [key: string]: Json };
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Profile = {
  /** = auth.users.id */
  id: string;
  full_name: string;
  theme: ThemeChoice;
  created_at: string;
  updated_at: string;
};

export type OrganizationMember = {
  id: string;
  organization_id: string;
  user_id: string;
  is_owner: boolean;
  is_active: boolean;
  title: string | null;
  module_access: ModuleAccess;
  created_at: string;
  updated_at: string;
};

export type PlatformAdmin = {
  user_id: string;
  created_at: string;
};

export type AuditLogRow = {
  id: string;
  organization_id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  /** NULL only after the actor's account was deleted. */
  actor_id: string | null;
  payload: { [key: string]: Json };
  created_at: string;
};

export type UserTablePref = {
  id: string;
  user_id: string;
  organization_id: string;
  table_key: string;
  columns: Json;
  created_at: string;
  updated_at: string;
};

// ── Phase 1 Task 1: trucks (migration 0002) ──
import type { Ownership, TruckStatus } from "@/lib/trucks/model";

export type Truck = {
  id: string;
  organization_id: string;
  unit_number: string;
  status: TruckStatus;
  vin: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  plate_number: string | null;
  plate_state: string | null;
  ownership: Ownership;
  vendor: string | null;
  odometer_mi: number | null;
  annual_inspection_expires_on: string | null;
  registration_expires_on: string | null;
  external_vehicle_id: string | null;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
// ── end Phase 1 Task 1 ──

// ── Phase 1 Task 2: trailers (migration 0003) ──
import type { EquipmentType, TrailerStatus } from "@/lib/trailers/model";

export type Trailer = {
  id: string;
  organization_id: string;
  unit_number: string;
  status: TrailerStatus;
  equipment_type: EquipmentType;
  vin: string | null;
  make: string | null;
  year: number | null;
  plate_number: string | null;
  plate_state: string | null;
  ownership: Ownership;
  vendor: string | null;
  length_ft: number | null;
  annual_inspection_expires_on: string | null;
  registration_expires_on: string | null;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
// ── end Phase 1 Task 2 ──
