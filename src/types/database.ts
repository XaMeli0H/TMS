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

// ── Phase 2 Task 1: loads (migration 0008) ──
// The load unions live here; src/lib/telematics/simulator.ts re-exports LoadStatus.
// DriverStatus (load_list.driver_status) is imported above, in the Phase 1 Task 3 block.

export type LoadStatus =
  | "booked"
  | "assigned"
  | "en_route_to_shipper"
  | "at_shipper"
  | "loaded"
  | "en_route_to_receiver"
  | "at_receiver"
  | "delivered"
  | "cancelled";
export type BillingStatus = "not_ready" | "missing_paperwork" | "ready_to_bill" | "billed" | "paid";
export type LoadType = "spot" | "contract" | "dedicated" | "internal";
export type StopType = "pickup" | "delivery";
export type ChargeKind = "linehaul" | "fuel_surcharge" | "detention" | "lumper" | "storage" | "misc";
export type LoadEventField = "status" | "billing_status";
export type LoadEventSource = "manual" | "telematics";
export type LoadDocumentKind = "rate_confirmation" | "bol" | "pod" | "lumper_receipt" | "other";
export type LoadDocumentReviewStatus = "pending" | "accepted" | "rejected";

export type Load = {
  id: string;
  organization_id: string;
  load_number: string;
  customer_id: string;
  customer_ref: string | null;
  status: LoadStatus;
  billing_status: BillingStatus;
  load_type: LoadType;
  dispatcher_member_id: string | null;
  sales_rep_member_id: string | null;
  driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  commodity: string | null;
  weight_lb: number | null;
  loaded_mi: number | null;
  empty_mi: number | null;
  loaded_mi_estimated: boolean;
  empty_mi_estimated: boolean;
  notes: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LoadStop = {
  id: string;
  organization_id: string;
  load_id: string;
  sequence: number;
  stop_type: StopType;
  place_id: string;
  appointment_start: string;
  appointment_end: string | null;
  arrived_at: string | null;
  departed_at: string | null;
  reference: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type LoadCharge = {
  id: string;
  organization_id: string;
  load_id: string;
  /** Position in the load's charge list, 1-based (Task 7 fix round 1). */
  sequence: number;
  kind: ChargeKind;
  amount_cents: number;
  description: string | null;
  created_at: string;
  updated_at: string;
};

/** Append-only; the values of from_status and to_status belong to `field` (load_status_events_values). */
export type LoadStatusEvent = {
  id: string;
  organization_id: string;
  load_id: string;
  field: LoadEventField;
  from_status: LoadStatus | BillingStatus | null;
  to_status: LoadStatus | BillingStatus;
  stop_id: string | null;
  occurred_at: string;
  recorded_at: string;
  actor_id: string | null;
  source: LoadEventSource;
  note: string | null;
  created_at: string;
};

export type LoadDocument = {
  id: string;
  organization_id: string;
  load_id: string;
  kind: LoadDocumentKind;
  file_path: string;
  review_status: LoadDocumentReviewStatus;
  uploaded_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Read and written by next_load_number() only; no client role has a grant. */
export type LoadNumberCounter = {
  organization_id: string;
  period: string;
  last_value: number;
};

/** A row of the view load_list (live loads only). */
export type LoadListRow = Load & {
  customer_name: string;
  driver_name: string | null;
  driver_number: string | null;
  driver_status: DriverStatus | null;
  driver_archived_at: string | null;
  truck_unit: string | null;
  truck_archived_at: string | null;
  trailer_unit: string | null;
  trailer_archived_at: string | null;
  dispatcher_name: string | null;
  first_pickup_at: string | null;
  first_pickup_end: string | null;
  first_pickup_place_name: string | null;
  first_pickup_city: string | null;
  first_pickup_state: string | null;
  first_pickup_tz: string | null;
  last_delivery_at: string | null;
  last_delivery_end: string | null;
  last_delivery_place_name: string | null;
  last_delivery_city: string | null;
  last_delivery_state: string | null;
  last_delivery_tz: string | null;
  current_stop_id: string | null;
  current_stop_sequence: number | null;
  current_stop_type: StopType | null;
  current_stop_place_name: string | null;
  current_stop_city: string | null;
  current_stop_state: string | null;
  current_stop_tz: string | null;
  current_stop_lat: number | null;
  current_stop_lng: number | null;
  current_stop_appointment_start: string | null;
  current_stop_appointment_end: string | null;
  stop_count: number;
  total_cents: number;
  linehaul_cents: number;
  fuel_surcharge_cents: number;
  status_rank: number;
};

/** A row of the view load_stop_list. */
export type LoadStopView = LoadStop & {
  place_name: string;
  place_city: string;
  place_state: string;
  place_timezone: string;
  place_lat: number | null;
  place_lng: number | null;
  place_is_banned: boolean;
};

/** A row of the view load_event_list. */
export type LoadEventView = LoadStatusEvent & { actor_name: string | null };
// ── end Phase 2 Task 1 ──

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
