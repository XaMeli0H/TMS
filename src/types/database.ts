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

// ── Phase 1 Task 3: teams and drivers (migration 0004) ──
import type { DriverStatus, DriverType } from "@/lib/drivers/model";

export type Team = {
  id: string;
  organization_id: string;
  name: string;
  manager_member_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the team_list view: the team, its manager's name (null when none or not visible) and its live drivers. */
export type TeamListRow = Team & { manager_name: string | null; driver_count: number };

export type Driver = {
  id: string;
  organization_id: string;
  driver_number: string;
  first_name: string;
  last_name: string;
  status: DriverStatus;
  driver_type: DriverType;
  phone: string | null;
  email: string | null;
  team_id: string | null;
  fleet_manager_member_id: string | null;
  user_id: string | null;
  cdl_number: string | null;
  cdl_state: string | null;
  cdl_expires_on: string | null;
  medical_card_expires_on: string | null;
  hired_on: string | null;
  terminated_on: string | null;
  home_city: string | null;
  home_state: string | null;
  external_driver_id: string | null;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the driver_list view; Task 4 appends the current truck and trailer (DriverCurrentEquipment). */
export type DriverListRow = Driver & { team_name: string | null; fleet_manager_name: string | null } & DriverCurrentEquipment;
// ── end Phase 1 Task 3 ──

// ── Phase 1 Task 5: customers (migration 0006) ──
import type { CustomerStatus } from "@/lib/customers/model";

export type Customer = {
  id: string;
  organization_id: string;
  name: string;
  status: CustomerStatus;
  mc_number: string | null;
  dot_number: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  billing_email: string | null;
  address_line1: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  payment_terms_days: number;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
// ── end Phase 1 Task 5 ──

// ── Phase 1 Task 6: places (migration 0007) ──
import type { OvernightParking } from "@/lib/places/model";

export type Place = {
  id: string;
  organization_id: string;
  name: string;
  address_line1: string;
  city: string;
  state: string;
  zip: string | null;
  lat: number | null;
  lng: number | null;
  timezone: string;
  geofence_radius_m: number;
  is_banned: boolean;
  overnight_parking: OvernightParking;
  tags: string[];
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
// ── end Phase 1 Task 6 ──

// ── Phase 1 Task 4: equipment assignments (migration 0005) ──
export type AssetType = "truck" | "trailer";

export type EquipmentAssignment = {
  id: string;
  organization_id: string;
  driver_id: string;
  asset_type: AssetType;
  truck_id: string | null;
  trailer_id: string | null;
  started_at: string;
  ended_at: string | null;
  created_by: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
};

/** The columns driver_list appends: the driver's open truck and trailer (null when none, or when the caller cannot view that unit's module). */
export type DriverCurrentEquipment = {
  truck_id: string | null;
  truck_unit: string | null;
  truck_since: string | null;
  trailer_id: string | null;
  trailer_unit: string | null;
  trailer_since: string | null;
};
// ── end Phase 1 Task 4 ──
