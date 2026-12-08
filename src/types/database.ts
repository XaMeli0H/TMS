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
  /** Not writable by clients (no column grant until a feature uses it). */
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
  /** The person's own zone for event times (migration 0020); null = follow the active room's. One of US_TIMEZONES. */
  timezone: string | null;
  /** Id of the newest release the person marked as read (src/lib/releases/notes.ts); null: never (migration 0019). */
  release_seen: string | null;
  /** Not read by the app (the session names its columns); kept for the table's shape. */
  created_at?: string;
  updated_at?: string;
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

/** Written only by record_audit_event (clients: actor = the caller, entity type from audit_required_rights) or the service key. */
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

/** A row of audit_entity_feed(p_org, p_entity_type, p_entity_id, p_limit): room admins only; the actor by name (room_actor_name), never by id. */
export type AuditFeedRow = {
  id: string;
  action: string;
  /** A current or former member's name, "Platform support" for anyone else, null without an actor. */
  actor_name: string | null;
  /** jsonb object; its shape depends on the action and is not trusted by the reader. */
  payload: Json;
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
  /** The room's own ownership name (fleet_options, kind ownership): set exactly when ownership is "custom" (0032). */
  ownership_option_id: string | null;
  vendor: string | null;
  odometer_mi: number | null;
  annual_inspection_expires_on: string | null;
  registration_expires_on: string | null;
  /** A permanent registration: no date on purpose (0032). */
  registration_no_expiry: boolean;
  external_vehicle_id: string | null;
  /** Six upper-case hex pairs with colons, unique among the room's live trucks (0032). */
  eld_mac_address: string | null;
  /** The iPass or E-ZPass transponder number, unique among the room's live trucks (0032). */
  toll_device_number: string | null;
  notes: string | null;
  /** Safety notes of the truck (0040), up to 2000 characters. */
  safety_notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A truck as the list and the card read it: with the label of its own ownership name (TRUCK_LIST.select). */
export type TruckListRow = Truck & { ownership_option: { label: string } | null };
// ── end Phase 1 Task 1 ──

// ── Phase 1 Task 2: trailers (migration 0003) ──
import type { EquipmentType, TrailerStatus } from "@/lib/trailers/model";

export type Trailer = {
  id: string;
  organization_id: string;
  unit_number: string;
  status: TrailerStatus;
  equipment_type: EquipmentType;
  /** The room's own trailer type (fleet_options, kind trailer_type): set exactly when equipment_type is "custom" (0032). */
  equipment_type_option_id: string | null;
  vin: string | null;
  make: string | null;
  year: number | null;
  plate_number: string | null;
  plate_state: string | null;
  ownership: Ownership;
  /** The room's own ownership name: set exactly when ownership is "custom" (0032). */
  ownership_option_id: string | null;
  vendor: string | null;
  length_ft: number | null;
  annual_inspection_expires_on: string | null;
  registration_expires_on: string | null;
  /** A permanent registration: no date on purpose (0032). */
  registration_no_expiry: boolean;
  notes: string | null;
  /** The trailer's home yard: a live yard of the room when chosen; may since be archived or no longer a yard (0041). */
  home_place_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A trailer as the list and the card read it: with the labels of its own type and ownership name (TRAILER_LIST.select). */
export type TrailerListRow = Trailer & { equipment_type_option: { label: string } | null; ownership_option: { label: string } | null; home_place: { name: string; zone_kind: ZoneKind | null; archived_at: string | null } | null };
// ── end Phase 1 Task 2 ──

// ── Fleet lists (migration 0032) ──
import type { FleetOptionKind } from "@/lib/fleet/options";

/** A room's own trailer type or ownership name, kept in Settings › Fleet lists. */
export type FleetOption = {
  id: string;
  organization_id: string;
  kind: FleetOptionKind;
  label: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A room's place for one Fleet lists name (0045): `entry` is a preset value or `option:<uuid>`; `hidden` applies to presets only. */
export type FleetListEntry = {
  id: string;
  organization_id: string;
  kind: FleetOptionKind;
  entry: string;
  position: number;
  hidden: boolean;
  created_at: string;
  updated_at: string;
};
// ── end Fleet lists ──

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
  /** 0049: credit check and the factor's approval of this customer's invoices. */
  credit_status: CreditStatus;
  factoring_status: CreditStatus;
  /** Null: no limit set. */
  credit_limit_cents: number | null;
  /** Internal rating 1..5; null: not rated. */
  rating: number | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
export type CreditStatus = "unknown" | "approved" | "pending" | "declined";
// ── end Phase 1 Task 5 ──

// ── Phase 1 Task 6: places (migration 0007) ──
import type { OvernightParking } from "@/lib/places/model";
import type { ZoneKind } from "@/lib/zones/model";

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
  /** Null for an ordinary place; a zone has coordinates (0041). */
  zone_kind: ZoneKind | null;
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
export type ChargeKind =
  | "linehaul"
  | "fuel_surcharge"
  | "detention"
  | "lumper"
  | "storage"
  | "layover"
  | "tonu"
  | "extra_stop"
  | "extra_mileage"
  | "tarping"
  | "driver_assist"
  | "permit"
  | "misc";
/** 0047: what may wait for the broker's approval (load_pending_charges): everything but the agreed rate. */
export type PendingChargeKind = Exclude<ChargeKind, "linehaul" | "fuel_surcharge">;
export type PendingChargeStatus = "pending" | "approved" | "rejected";
export type LoadEventField = "status" | "billing_status";
export type LoadEventSource = "manual" | "telematics";
/** revised_rate_confirmation and permit since 0048. */
export type LoadDocumentKind = "rate_confirmation" | "revised_rate_confirmation" | "bol" | "pod" | "lumper_receipt" | "permit" | "other";
export type LoadDocumentReviewStatus = "pending" | "accepted" | "rejected";
export type LoadDocumentSource = "office" | "driver_link";
export type LoadDocumentMime = "application/pdf" | "image/jpeg" | "image/png" | "image/heic" | "image/tiff";
/** load_list.pod_state: accepted when a live POD is accepted, else pending when one awaits review, else none. */
export type PodState = "accepted" | "pending" | "none";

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
  /** The second driver of a team load (0042); null on a solo load. */
  co_driver_id: string | null;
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
  /**
   * Load history (0031): when the load was imported from the previous system (null for a load made in TMS),
   * and its number there. An imported load is closed history: read-only, out of every work queue.
   * Optional: fixtures written before 0031.
   */
  imported_at?: string | null;
  legacy_load_number?: string | null;
  /**
   * Route miles (0044): the miles actually driven, from the Samsara odometer or typed (actual_mi_manual,
   * which the sweep never overwrites); null until known. Reporting only: pay reads loaded_mi and empty_mi.
   * actual_mi_checked_at is the sweep's last attempt (service role). Optional: fixtures written before 0044.
   */
  actual_loaded_mi?: number | null;
  actual_empty_mi?: number | null;
  actual_mi_manual?: boolean;
  actual_mi_checked_at?: string | null;
  /** 0046: the trip the load runs in (written only by the trip functions). */
  trip_id?: string | null;
};

/** A cached road leg (0044, route_legs): coordinates rounded to 4 decimals; road_mi null when Apple had no route. */
export type RouteLeg = {
  id: string;
  organization_id: string;
  from_lat: number;
  from_lng: number;
  to_lat: number;
  to_lng: number;
  road_mi: number | null;
  /** [[lat, lng], ...], at most LINE_MAX_POINTS points. */
  line: [number, number][] | null;
  fetched_at: string;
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
  /** 0046: the window is first come, first served (open hours), not an appointment. */
  fcfs: boolean;
  created_at: string;
  updated_at: string;
};

/** 0047: money a broker has not agreed to yet; written only by pending_charge_add and pending_charge_decide. */
export type LoadPendingCharge = {
  id: string;
  organization_id: string;
  load_id: string;
  kind: PendingChargeKind;
  amount_cents: number;
  description: string | null;
  status: PendingChargeStatus;
  created_by: string | null;
  decided_at: string | null;
  decided_by: string | null;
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
  /** Decision 12 (0027): true when the step was too fast for its leg and its time was confirmed; null otherwise. Optional: fixtures written before it. */
  time_confirmed?: boolean | null;
};

/** Written only by document_add, upload_link_add_document, document_review and document_archive (0008 section 10). */
export type LoadDocument = {
  id: string;
  organization_id: string;
  load_id: string;
  kind: LoadDocumentKind;
  /** <organization_id>/<load_id>/<uuid>.<ext> in the load-documents bucket (src/lib/documents/paths.ts). */
  file_path: string;
  /** The uploader's file name, 1..255 characters. */
  original_name: string;
  size_bytes: number;
  mime: LoadDocumentMime;
  source: LoadDocumentSource;
  /** Set exactly for source driver_link. */
  upload_link_id: string | null;
  review_status: LoadDocumentReviewStatus;
  /** The rejection reason (at most 500 characters); null otherwise. */
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  /** Null for driver_link uploads. */
  uploaded_by: string | null;
  /** 0049: permits only; null otherwise. */
  expires_on: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view load_document_list (0008 section 10.4): the document with who uploaded and who reviewed it, by name (room_actor_name). */
export type LoadDocumentView = LoadDocument & {
  /** Null for a driver link upload, or an uploader the reader may not name. */
  uploaded_by_name: string | null;
  reviewed_by_name: string | null;
  /** The load's archived_at (the queue lists live loads' documents only). */
  load_archived_at: string | null;
};

/**
 * A row of load_upload_links as a client may read it: every column but
 * token_hash, which no client role can select (select these by name; `*` is
 * refused). UPLOAD_LINK_COLUMNS in src/lib/documents/link-rules.ts lists them.
 */
export type LoadUploadLink = {
  id: string;
  organization_id: string;
  load_id: string;
  expires_at: string;
  revoked_at: string | null;
  uploads_count: number;
  created_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of upload_link_resolve(token_hash) (service role only): the live link and what its page shows. */
export type UploadLinkResolved = {
  link_id: string;
  organization_id: string;
  load_id: string;
  expires_at: string;
  uploads_count: number;
  uploads_left: number;
  carrier_name: string;
  load_number: string;
  pickup_city: string | null;
  pickup_state: string | null;
  delivery_city: string | null;
  delivery_state: string | null;
};

/** A row of upload_link_issue(p_org, p_load_id, p_token_hash). */
export type UploadLinkIssued = { link_id: string; expires_at: string };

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
  /** 0042: the co-driver's name, appended to load_list. */
  co_driver_name: string | null;
  driver_number: string | null;
  driver_status: DriverStatus | null;
  driver_archived_at: string | null;
  truck_unit: string | null;
  truck_archived_at: string | null;
  trailer_unit: string | null;
  trailer_archived_at: string | null;
  /** The truck's and trailer's status (null without one); appended at the end of the view (fix round 1). */
  truck_status: Truck["status"] | null;
  trailer_status: Trailer["status"] | null;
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
  // Fix wave D, appended at the end of the view. Optional so fixtures written
  // before them still type-check; the view always sends them (absent reads
  // as unknown: no warning, no other load).
  /** The crew's dated papers (null without the crew member or without a date). */
  driver_cdl_expires_on?: string | null;
  driver_medical_card_expires_on?: string | null;
  truck_inspection_expires_on?: string | null;
  truck_registration_expires_on?: string | null;
  trailer_inspection_expires_on?: string | null;
  trailer_registration_expires_on?: string | null;
  /** Other loads of the room, assigned or under way, naming this load's driver (truck, trailer): under-way first, then by number. */
  driver_other_loads?: LoadRef[];
  truck_other_loads?: LoadRef[];
  trailer_other_loads?: LoadRef[];
  /** Every stop's place name and city in route order (the list's search). */
  stop_search?: string | null;
  /** Phase 4: the load's POD at a glance (the list's Docs column, the card's POD line). */
  pod_state: PodState;
  // ── Safety (Phase 7): the crew's live Safety papers (crew_compliance), card only. Optional like the papers above. ──
  driver_compliance?: CrewCompliance[];
  truck_compliance?: CrewCompliance[];
  trailer_compliance?: CrewCompliance[];
  // ── end Safety ──
  // ── Maintenance (Phase 8): the open repair of the truck and trailer (unit_open_repair). Optional like the
  // fix wave D columns; the card reads them (select *), the list's columns do not. ──
  truck_open_repair?: OpenRepair | null;
  trailer_open_repair?: OpenRepair | null;
  // ── end Maintenance ──
  // ── 0046: FCFS windows and the trip (optional like the appended columns above) ──
  first_pickup_fcfs?: boolean | null;
  last_delivery_fcfs?: boolean | null;
  current_stop_fcfs?: boolean | null;
  trip_id?: string | null;
  trip_number?: string | null;
  // ── 0047: what RPM divides (all charges but lumper), and the charges not approved yet ──
  rate_basis_cents: number;
  pending_cents: number;
};

/** Another load named by its id, number and status (load_list's *_other_loads, load_form_options' busy). */
export type LoadRef = { id: string; load_number: string; status: LoadStatus };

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
/** The seat of a truck row (migration 0042): a team truck has a primary driver and a co-driver; trailer rows are always primary. */
export type Seat = "primary" | "co";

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
  seat: Seat;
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

// ── Phase 3 Task 1: telematics (migration 0009) ──
// Self-contained: nothing here is imported from src/lib (src/lib/telematics/types.ts re-exports the unions).
export type TelematicsProvider = "samsara" | "simulator";
export type DutyStatus = "off_duty" | "sleeper_berth" | "driving" | "on_duty" | "yard_move" | "personal_conveyance" | "unknown";
/** A truck's engine as the provider last reported it (truck_positions.engine_state, migration 0033). */
export type EngineState = "off" | "on" | "idle";
export type TelematicsErrorCode = "auth" | "licence" | "rate_limited" | "unavailable" | "bad_response" | "no_token" | "internal";
/** `not_licensed`: the provider plan lacks it; `not_supported`: the driver cannot do it. */
export type CapabilityState = "available" | "not_licensed" | "not_supported";

/** The columns of telematics_connections a client may select (admin:view). */
export type TelematicsConnection = {
  id: string;
  organization_id: string;
  provider: TelematicsProvider;
  /** Only baseUrl: empty or https://api.samsara.com, api.eu… or api.ca… (checked by the database). */
  config: { baseUrl?: string };
  is_enabled: boolean;
  last_sync_at: string | null;
  /** End of the last sync that held the claim, ok or not (the cooldowns count from it). */
  last_attempt_at: string | null;
  /** Text built by our code from last_error_code; ≤ 300 characters, one line. */
  last_error: string | null;
  last_error_code: TelematicsErrorCode | null;
  /** Structurally CapabilityReport of src/lib/telematics/types.ts. */
  capabilities: { vehicles: number; gps: CapabilityState; hos: CapabilityState } | null;
  /** "Add new vehicles automatically": the sweep adds the provider's new vehicles as trucks (Samsara only). */
  auto_import: boolean;
  /** When the last automatic check started (its claim; at most one per 15 minutes). */
  auto_import_checked_at: string | null;
  /** Trucks the last automatic check added. */
  auto_import_added: number | null;
  /** Why the last automatic check failed, or null. */
  auto_import_error_code: TelematicsErrorCode | null;
  /** The room's Samsara Video Library page (0052), or null: the unit card's "Request video" opens it. */
  video_library_url: string | null;
  created_at: string;
  updated_at: string;
};

/** The sync state of telematics_connections: granted to no client, read and written by the service role only. */
export type TelematicsConnectionSyncState = {
  feed_cursor: string | null;
  sync_started_at: string | null;
  /** The running sync's claim id (claim_telematics_sync); null when free. */
  sync_claim: string | null;
  retry_after: string | null;
};

/** Every column of telematics_connections, as the service role reads it. */
export type TelematicsConnectionRow = TelematicsConnection & TelematicsConnectionSyncState;

/** Latest fix of a truck (written only by upsert_truck_positions). */
export type TruckPosition = {
  id: string;
  organization_id: string;
  truck_id: string;
  lat: number;
  lng: number;
  /** Whole degrees 0..359. */
  heading_deg: number | null;
  speed_mph: number | null;
  odometer_mi: number | null;
  /** Time of the fix. */
  located_at: string;
  /** When the sync stored it. */
  received_at: string;
  location_label: string | null;
  external_vehicle_id: string;
  created_at: string;
  updated_at: string;
  /** Latest fuel level in whole percent 0..100 and the provider's time of that reading; null together (0033, upsert_truck_vitals). */
  fuel_percent: number | null;
  fuel_at: string | null;
  /** Latest engine state and the provider's time of that reading; null together (0033). Cleared when the row's vehicle changes. */
  engine_state: EngineState | null;
  engine_at: string | null;
};

/** Latest hours-of-service snapshot of a driver (written only by upsert_driver_hos); whole minutes. */
export type DriverHos = {
  id: string;
  organization_id: string;
  driver_id: string;
  duty_status: DutyStatus;
  drive_remaining_min: number | null;
  shift_remaining_min: number | null;
  cycle_remaining_min: number | null;
  captured_at: string;
  received_at: string;
  created_at: string;
  updated_at: string;
};

/** One element of upsert_truck_positions' p_rows (absent optional keys store null). */
export type TruckPositionInput = {
  truck_id: string;
  lat: number;
  lng: number;
  located_at: string;
  external_vehicle_id: string;
  heading_deg?: number | null;
  speed_mph?: number | null;
  odometer_mi?: number | null;
  location_label?: string | null;
};

/**
 * One element of upsert_truck_vitals' p_rows (migration 0033): each value with
 * its time or neither, at least one value; fuel_percent whole 0..100. Written
 * only onto an existing truck_positions row, each part only when newer.
 */
export type TruckVitalsInput = {
  truck_id: string;
  fuel_percent?: number;
  fuel_at?: string;
  engine_state?: EngineState;
  engine_at?: string;
};

/** Latest GPS point of a trailer (written only by upsert_trailer_positions, migration 0036). */
export type TrailerPosition = {
  id: string;
  organization_id: string;
  trailer_id: string;
  lat: number;
  lng: number;
  heading_deg: number | null;
  speed_mph: number | null;
  located_at: string;
  received_at: string;
  location_label: string | null;
  external_trailer_id: string;
  created_at: string;
  updated_at: string;
};

/** One element of upsert_trailer_positions' p_rows (migration 0036). */
export type TrailerPositionInput = Pick<
  TrailerPosition,
  "trailer_id" | "lat" | "lng" | "heading_deg" | "speed_mph" | "located_at" | "location_label" | "external_trailer_id"
>;

/** Kind of a camera still: taken at the start or at the end of a trip. */
export type TruckCameraStillKind = "trip_start" | "trip_end" | "requested";

/**
 * The last road-facing camera still of a truck, as clients see the table (migration 0037).
 * The provider's link (`url`) is not readable by any client; the server reads it with the service role.
 */
export type TruckCameraStill = {
  id: string;
  organization_id: string;
  truck_id: string;
  external_vehicle_id: string;
  kind: TruckCameraStillKind;
  taken_at: string;
  url_expires_at: string;
  received_at: string;
  created_at: string;
  updated_at: string;
};

/** One element of upsert_truck_camera_stills' p_rows (migration 0037). url is https://... or "sim:camera-still". */
export type TruckCameraStillInput = Pick<TruckCameraStill, "truck_id" | "external_vehicle_id" | "kind" | "taken_at" | "url_expires_at"> & {
  url: string;
};

/** One element of upsert_driver_hos' p_rows (absent clocks store null). */
export type DriverHosInput = {
  driver_id: string;
  duty_status: DutyStatus;
  captured_at: string;
  drive_remaining_min?: number | null;
  shift_remaining_min?: number | null;
  cycle_remaining_min?: number | null;
};

/** A row of the view live_truck_list: every live truck of the room, readable with dispatch:view. */
export type LiveTruckRow = {
  truck_id: string;
  organization_id: string;
  unit_number: string;
  /** The truck's plate: the live map names the truck by it (the unit number when null). */
  plate_number: string | null;
  /** The truck's status (same union as Truck["status"], declared above in this file). */
  truck_status: Truck["status"];
  /** Driver of the open truck assignment. */
  driver_id: string | null;
  driver_name: string | null;
  /** The load the truck is on: in transit before planned, then the earliest first pickup, then the id (src/lib/dispatch/truck-load.ts). */
  active_load_id: string | null;
  /** Active truck with a driver and no active load (spec 10а.5). */
  is_free: boolean;
  lat: number | null;
  lng: number | null;
  heading_deg: number | null;
  speed_mph: number | null;
  located_at: string | null;
  location_label: string | null;
  duty_status: DutyStatus | null;
  drive_remaining_min: number | null;
  shift_remaining_min: number | null;
  cycle_remaining_min: number | null;
  hos_captured_at: string | null;
  /** A team truck's co-driver (the open co seat, 0042); driver_id is the primary seat. */
  co_driver_id: string | null;
  co_driver_name: string | null;
};
// ── end Phase 3 Task 1 ──

// ── Phase 5 Tasks 1–3: invoices and accounting settings (migration 0010) ──
export type InvoiceStatus = "issued" | "paid" | "void";
export type PaymentMethod = "ach" | "check" | "wire" | "factoring" | "other";

/** One row per room at most; written by a room admin (admin:edit), read with accounting:view or by a room admin. */
export type AccountingSettings = {
  id: string;
  organization_id: string;
  carrier_details: string | null;
  remit_to: string | null;
  invoice_footer: string | null;
  /** Used when a customer has no payment terms of its own. */
  default_payment_terms_days: number;
  /** Migration 0022: the QuickBooks product/service name of each line kind; a kind left out uses its default (src/lib/accounting/qbo.ts). */
  qbo_item_names: Partial<Record<ChargeKind, string>>;
  /** 0047: the usual factor and its fee, prefilled when an invoice is marked factored. */
  factor_name?: string | null;
  factor_fee_percent?: number | null;
  created_at: string;
  updated_at: string;
};

/** The snapshot an invoice carries: what it says, whatever changes on the load or customer afterwards. */
export type InvoiceSnapshotColumns = {
  customer_id: string;
  customer_name: string;
  customer_address_line1: string | null;
  customer_city: string | null;
  customer_state: string | null;
  customer_zip: string | null;
  customer_mc_number: string | null;
  customer_billing_email: string | null;
  load_number: string;
  customer_ref: string | null;
  pickup_city: string | null;
  pickup_state: string | null;
  /** "YYYY-MM-DD": the first pickup's arrival (else appointment) day in its place's zone. */
  pickup_on: string | null;
  delivery_city: string | null;
  delivery_state: string | null;
  /** "YYYY-MM-DD": the last delivery's arrival (else appointment) day in its place's zone. */
  delivery_on: string | null;
  total_cents: number;
  payment_terms_days: number;
  issued_on: string;
  due_on: string;
  /** The room's name at issue (the From block when there are no carrier details). */
  carrier_name: string;
  /** accounting_settings.carrier_details, remit_to and invoice_footer at issue: the printed invoice reads these, never the settings. */
  carrier_details: string | null;
  remit_to: string | null;
  invoice_footer: string | null;
};

/** Written only by invoice_create, invoice_mark_paid and invoice_void (migration 0010); read with accounting:view. */
export type Invoice = InvoiceSnapshotColumns & {
  id: string;
  organization_id: string;
  load_id: string;
  /** 1 for a load's first invoice; 2, 3 … after a void (the number's suffix). */
  sequence: number;
  invoice_number: string;
  status: InvoiceStatus;
  paid_on: string | null;
  paid_cents: number | null;
  payment_method: PaymentMethod | null;
  payment_reference: string | null;
  paid_at: string | null;
  paid_by: string | null;
  voided_at: string | null;
  void_reason: string | null;
  voided_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** 0047: the factored mark; all four set or all null. */
  factored_on?: string | null;
  factor_name?: string | null;
  factor_fee_cents?: number | null;
  factor_advance_cents?: number | null;
  /** Migration 0022: when the invoice last went into a QuickBooks file downloaded with accounting edit; null before. */
  qbo_exported_at: string | null;
};

export type InvoiceLine = {
  id: string;
  organization_id: string;
  invoice_id: string;
  sequence: number;
  kind: ChargeKind;
  description: string | null;
  amount_cents: number;
  created_at: string;
  updated_at: string;
};

/** A row of the view invoice_list (accounting:view): the invoice without who acted, and its load's version and billing status. */
export type InvoiceListRow = Omit<Invoice, "paid_by" | "voided_by" | "created_by"> & {
  /** The load's updated_at: the version invoice_mark_paid and invoice_void compare. */
  load_updated_at: string;
  load_billing_status: BillingStatus;
};

/** A row of the view accounting_ready_list (accounting:view): a live delivered load in ready_to_bill, or (0047) a cancelled one with TONU. */
export type AccountingReadyRow = {
  id: string;
  organization_id: string;
  load_number: string;
  customer_id: string;
  customer_name: string;
  customer_payment_terms_days: number | null;
  customer_ref: string | null;
  billing_status: BillingStatus;
  delivered_at: string | null;
  /** The load's version, which invoice_create compares. */
  updated_at: string;
  total_cents: number;
  pod_state: PodState;
  /** Invoices of the load voided before. */
  voided_count: number;
  first_pickup_city: string | null;
  first_pickup_state: string | null;
  last_delivery_city: string | null;
  last_delivery_state: string | null;
  /** Company rules (2026-11-16): the papers invoice_create still needs (invoice_papers_missing), in its order. */
  documents_missing: ("rate_confirmation" | "bol" | "pod")[];
  /** 0047: a cancelled load is billed for its TONU only, dated from its cancellation. */
  status?: LoadStatus;
  cancelled_at?: string | null;
};

/** 0047: a dispatcher's percent from a day on; rows are never edited. */
export type DispatcherCommissionTerms = {
  id: string;
  organization_id: string;
  member_id: string;
  percent: number;
  valid_from: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of load_profit(p_org, p_load_ids) (0047). profit_cents is null when `missing` names what it lacks. */
export type LoadProfitRow = {
  load_id: string;
  revenue_cents: number;
  lumper_cents: number;
  driver_pay_cents: number | null;
  driver_pay_settled: boolean;
  commission_cents: number;
  truck_cost_cents: number | null;
  cost_source: "truck" | "fleet" | "none";
  profit_cents: number | null;
  missing: "truck" | "miles" | "pay_terms" | "expenses" | null;
};

/** A row of report_dispatcher_money(p_org, p_from, p_to) (0047); member_id null: loads without a dispatcher. */
export type ReportDispatcherMoneyRow = { member_id: string | null; commission_cents: number; profit_cents: number | null; profit_unknown: number };

/** A row of the view load_invoice_summary (loads:view): what the load card shows of a load's invoices. */
export type LoadInvoiceSummary = {
  id: string;
  organization_id: string;
  load_id: string;
  sequence: number;
  invoice_number: string;
  status: InvoiceStatus;
  issued_on: string;
  due_on: string;
  paid_on: string | null;
  created_at: string;
};
// ── end Phase 5 Tasks 1–3 ──

// ── Phase 6 Task 1: reports (migration 0011) ──

/** The one row of report_summary(p_org, p_from, p_to): integers only (cents, tenths of a mile, counts). */
export type ReportSummaryRow = {
  loads: number;
  revenue_cents: number;
  linehaul_cents: number;
  /** Loaded miles × 10 of the loads that have them. */
  loaded_tenths: number;
  /** Loads with loaded miles above zero, and their revenue (the rate per mile's numerator). */
  miles_loads: number;
  miles_revenue_cents: number;
  /**
   * Empty miles × 10 of every delivered load (a missing value as 0), the loaded
   * miles × 10 of every load (equal to loaded_tenths since 0028), and how many
   * loads have their empty miles recorded (owner decision 2026-11-17).
   */
  empty_tenths: number;
  empty_base_loaded_tenths: number;
  empty_known: number;
  /** Loads that arrived at their last delivery by the window's end, and loads with both times. */
  on_time: number;
  on_time_known: number;
  /** Cancelled, not archived loads with charges above zero, cancelled in the period. */
  cancelled_loads: number;
  cancelled_cents: number;
  /** 0047: TONU of the period's cancelled loads (inside revenue_cents) and the trucks that delivered. */
  tonu_cents?: number;
  trucks?: number;
};

export type ReportBy = "customer" | "driver" | "dispatcher" | "truck";

/** A row of report_breakdown(p_org, p_from, p_to, p_by). `key` is null for loads without a driver, dispatcher or truck. */
export type ReportBreakdownRow = {
  key: string | null;
  name: string | null;
  /** True only for a dispatcher whose membership has been deactivated since. */
  inactive: boolean;
  loads: number;
  revenue_cents: number;
  loaded_tenths: number;
  miles_revenue_cents: number;
  on_time: number;
  on_time_known: number;
  /** 0047: empty miles × 10, the loads that have them, and charges not approved yet. */
  empty_tenths?: number;
  empty_known?: number;
  pending_cents?: number;
};

/** A row of report_trend: a bucket (day, week from Monday, month or year) that has loads. */
export type ReportTrendRow = { bucket_start: string; loads: number; revenue_cents: number };
// ── end Phase 6 Task 1 ──

// ── Safety (Phase 7, migration 0012) ──
export type ComplianceOwnerType = "driver" | "truck" | "trailer";
export type DriverComplianceKind = "mvr" | "drug_test" | "clearinghouse_query" | "annual_review" | "other";
export type UnitComplianceKind = "insurance" | "ifta_decal" | "irp_cab_card" | "permit" | "other";
export type ComplianceItemKind = DriverComplianceKind | UnitComplianceKind;
/** The papers master data already holds: a driver's CDL and medical card, a unit's annual inspection and registration. */
export type RecordPaperKind = "cdl" | "medical_card" | "annual_inspection" | "registration";
export type ExpirationKind = ComplianceItemKind | RecordPaperKind;

export type ComplianceItem = {
  id: string;
  organization_id: string;
  owner_type: ComplianceOwnerType;
  driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  kind: ComplianceItemKind;
  /** The name of an `other` paper; null for every other kind. */
  title: string | null;
  expires_on: string;
  note: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** One element of crew_compliance (load_list's *_compliance): a live item of the crew member. */
export type CrewCompliance = { kind: ComplianceItemKind; title: string | null; expires_on: string };
/** One element of load_form_options' `compliance_expired`: an item past its date today. */
export type CrewComplianceExpired = { kind: ComplianceItemKind; title: string | null };

/** A row of the view compliance_expirations: a master-data paper (`record`) or a compliance item (`item`). */
export type ExpirationRow = {
  id: string;
  organization_id: string;
  source: "record" | "item";
  item_id: string | null;
  owner_type: ComplianceOwnerType;
  owner_id: string;
  owner_name: string;
  owner_number: string;
  kind: ExpirationKind;
  title: string | null;
  expires_on: string;
  note: string | null;
  /** The item's updated_at (its edit form posts it); null for a master-data paper. */
  updated_at: string | null;
};

export type AccidentSeverity = "minor" | "major";
export type AccidentPreventable = "yes" | "no" | "undetermined";
/** The case's status (decision 118, migration 0034): the four open ones in flow order, then closed. */
export type AccidentStatus = "open" | "waiting_police_report" | "waiting_insurance" | "in_repair" | "closed";

export type Accident = {
  id: string;
  organization_id: string;
  occurred_at: string;
  driver_id: string | null;
  truck_id: string | null;
  trailer_id: string | null;
  load_id: string | null;
  city: string | null;
  state: string | null;
  description: string;
  severity: AccidentSeverity;
  dot_recordable: boolean;
  injuries: number;
  fatalities: number;
  tow_away: boolean;
  citation_issued: boolean;
  preventable: AccidentPreventable;
  damage_estimate_cents: number | null;
  status: AccidentStatus;
  closed_at: string | null;
  closing_note: string | null;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** When the status last changed (trigger accidents_status_changed_at, 0034); rows before 0034 got closed_at or created_at. */
  status_changed_at: string;
};

/** A row of the view accident_list. */
export type AccidentListRow = Accident & {
  driver_name: string | null;
  driver_number: string | null;
  truck_unit: string | null;
  trailer_unit: string | null;
  load_number: string | null;
};

// ── Room files (migration 0035): files of a truck, trailer, accident or the company ──
/** Whose file it is; the company's files belong to the room itself. */
export type RoomFileOwnerType = "truck" | "trailer" | "accident" | "company";
/** The kinds of every owner type (src/lib/documents/room-file-kinds.ts lists which owner takes which). */
export type RoomFileKind =
  | "registration"
  | "insurance"
  | "inspection"
  | "title"
  | "lease"
  | "photo"
  | "other"
  | "police_report"
  | "insurance_claim"
  | "repair_estimate"
  | "driver_statement"
  | "citation"
  | "insurance_certificate"
  | "operating_authority"
  | "w9"
  | "ifta_license";
/** A row of room_files: written only by room_file_add and room_file_archive (0035). */
export type RoomFile = {
  id: string;
  organization_id: string;
  owner_type: RoomFileOwnerType;
  truck_id: string | null;
  trailer_id: string | null;
  accident_id: string | null;
  kind: RoomFileKind;
  /** <organization_id>/<owner_type>/<owner id>/<uuid>.<ext> in the room-files bucket (the company's owner id is the room id). */
  file_path: string;
  original_name: string;
  size_bytes: number;
  mime: LoadDocumentMime;
  /** Null when the uploader's account was deleted. */
  uploaded_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
/** A row of the view room_file_list (0035): the file and its uploader's name in the room. */
export type RoomFileListRow = RoomFile & { uploaded_by_name: string | null };
// ── end Room files ──

// ── Company files and load comments (migration 0048) ──
export type CompanyFolderKey =
  | "company_documentation"
  | "accidents"
  | "driver_qualification"
  | "hours_of_service"
  | "vehicle_maintenance"
  | "drug_alcohol"
  | "ifta"
  | "accounting"
  | "factoring";
export type CompanyFolderModule = "safety" | "accounting";
export type CompanyFileLinkType = "driver" | "truck" | "trailer" | "load";
export type CompanyFileCategory = {
  id: string;
  organization_id: string;
  folder_key: CompanyFolderKey;
  name: string;
  position: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
/** A row of the view company_file_list. The link is null for a reader without view of the linked record. */
export type CompanyFileListRow = {
  id: string;
  organization_id: string;
  folder_key: CompanyFolderKey;
  category_id: string | null;
  category_name: string | null;
  name: string;
  note: string | null;
  document_date: string | null;
  expires_on: string | null;
  link_type: CompanyFileLinkType | null;
  link_id: string | null;
  link_label: string | null;
  /** <organization_id>/<uuid>.<ext> in the company-files bucket. */
  file_path: string;
  size_bytes: number;
  mime: LoadDocumentMime;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
/** A row of the view load_comment_list: a removed comment has no body. */
export type LoadCommentListRow = {
  id: string;
  organization_id: string;
  load_id: string;
  body: string | null;
  author_id: string | null;
  author_name: string | null;
  edited_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
// ── end Company files and load comments ──
// ── end Safety ──

// ── Phase 8 Task 1: maintenance, repair orders (migration 0013) ──

export type RepairStatus = "reported" | "scheduled" | "in_service" | "completed" | "cancelled";
export type RepairKind = "repair" | "preventive" | "inspection" | "tires" | "other";
export type RepairUrgency = "low" | "normal" | "urgent";

/** A row of repair_orders. Money in integer cents; days as YYYY-MM-DD in the room's zone. */
export type RepairOrder = {
  id: string;
  organization_id: string;
  /** RO-YYMM-NNNN, issued by the database. */
  ro_number: string;
  unit_type: AssetType;
  truck_id: string | null;
  trailer_id: string | null;
  problem: string;
  kind: RepairKind;
  urgency: RepairUrgency;
  reported_by: string | null;
  reported_on: string;
  vendor: string | null;
  scheduled_on: string | null;
  /** Trucks only. */
  odometer_mi: number | null;
  parts_cents: number | null;
  labor_cents: number | null;
  vendor_invoice_number: string | null;
  notes: string | null;
  status: RepairStatus;
  completed_on: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view repair_order_list (maintenance:view): the repair order with its unit's number and total cost. */
export type RepairOrderListRow = RepairOrder & {
  unit_id: string;
  unit_number: string;
  unit_archived_at: string | null;
  /** parts + labor; null while neither is known. */
  total_cents: number | null;
  urgency_rank: number;
  status_rank: number;
};

/** A row of the view repair_order_event_list: one change of state with the actor's name. */
export type RepairOrderEventView = {
  id: string;
  organization_id: string;
  repair_order_id: string;
  from_status: RepairStatus | null;
  to_status: RepairStatus;
  note: string | null;
  occurred_at: string;
  created_at: string;
  actor_name: string | null;
};

/** A row of safety_crew_options(p_org) (migration 0012): a driver, truck or trailer a compliance item or an accident may name; id and label only. */
export type SafetyCrewOptionRow = { owner_type: ComplianceOwnerType; id: string; label: string; sort_key: string };

/** A row of repair_unit_options(p_org): a truck or trailer a repair order may name. */
export type RepairUnitOption = { unit_type: AssetType; id: string; unit_number: string };

/** unit_open_repair: a unit's repair order in service, or an urgent one still open (load_list's truck_open_repair / trailer_open_repair). */
export type OpenRepair = { id: string; ro_number: string; problem: string; status: RepairStatus; urgency: RepairUrgency };
// ── end Phase 8 Task 1 ──

// ── Planner (Phase 9, migration 0014) ──
/** A row of the view planner_driver_list: a driver of the room, neither terminated nor archived, readable with dispatch:view. */
export type PlannerDriverRow = {
  driver_id: string;
  organization_id: string;
  driver_number: string;
  driver_name: string;
  driver_status: DriverStatus;
  /** The truck of the driver's open truck assignment. */
  truck_id: string | null;
  truck_unit: string | null;
  /** Company rules (2026-11-16): the papers a new assignment checks ("YYYY-MM-DD"). */
  driver_cdl_expires_on: string | null;
  driver_medical_card_expires_on: string | null;
};

/** Dispatchers (0042): the row details planner_driver_list appends; the board reads them with the row. */
export type PlannerDriverDetails = {
  /** The driver's dispatcher (fleet_manager_member_id) and its name. */
  dispatcher_member_id: string | null;
  dispatcher_name: string | null;
  /** The other driver on the same truck, by seat. */
  co_seat_driver_name: string | null;
  /** The driver's open trailer assignment. */
  trailer_id: string | null;
  trailer_unit: string | null;
  equipment_type: string | null;
  /** The last delivery of the driver's latest open load (either seat); else home, now. */
  next_available_city: string | null;
  next_available_state: string | null;
  next_available_at: string;
};

/**
 * A row of the view planner_load_list: a load of the room, not archived and
 * not cancelled, readable with dispatch:view and loads:view. trip_start and
 * trip_end are the load's trip span (migration 0014): actual stamps first,
 * then the appointments; both null for a load without stops.
 */
export type PlannerLoadRow = {
  id: string;
  organization_id: string;
  load_number: string;
  customer_ref: string | null;
  status: LoadStatus;
  driver_id: string | null;
  customer_name: string;
  first_pickup_city: string | null;
  first_pickup_state: string | null;
  first_pickup_at: string | null;
  first_pickup_end: string | null;
  first_pickup_tz: string | null;
  last_delivery_city: string | null;
  last_delivery_state: string | null;
  last_delivery_at: string | null;
  last_delivery_end: string | null;
  trip_start: string | null;
  trip_end: string | null;
  /** 0042, appended to planner_load_list. */
  co_driver_id: string | null;
  co_driver_name: string | null;
  /** 0046, appended. */
  first_pickup_fcfs?: boolean | null;
  last_delivery_fcfs?: boolean | null;
};
// ── end Planner ──

// ── Stats charts (Phase 6b, migrations 0011 §4 and 0013 §10) ──
/** A row of stats_entered: loads created on a day of the room's zone by one dispatcher (null key: none). */
export type StatsEnteredRow = { day: string; dispatcher_member_id: string | null; dispatcher_name: string | null; loads: number; linehaul_cents: number };
export type StatsMovedBy = "delivered" | "picked_up";
/** A row of stats_moved: loads delivered or picked up on a day, with each kind of charge summed. */
export type StatsMovedRow = {
  day: string;
  loads: number;
  linehaul_cents: number;
  fuel_surcharge_cents: number;
  detention_cents: number;
  lumper_cents: number;
  storage_cents: number;
  misc_cents: number;
};
/** A row of stats_weekly: delivered loads of a week (from Sunday) and load type. */
export type StatsWeeklyRow = {
  week_start: string;
  load_type: LoadType;
  loads: number;
  revenue_cents: number;
  linehaul_cents: number;
  loaded_tenths: number;
  empty_tenths: number;
  miles_revenue_cents: number;
};
/** A row of stats_sales: delivered loads of a week by sales rep (null key: none). */
export type StatsSalesRow = { week_start: string; sales_rep_member_id: string | null; sales_rep_name: string | null; inactive: boolean; loads: number; revenue_cents: number };
/** A row of stats_fleet_ownership: units alive at the end of a month, by type and ownership (as it is now). */
/** option_label: the room's own name of a 'custom' unit (0032), null for a preset. */
export type StatsOwnershipRow = { month_start: string; unit_type: AssetType; ownership: Ownership; option_label: string | null; units: number };
/** A row of stats_trucks_by_hour: an hour of the day that has begun, active trucks busy with a load and free. */
export type StatsTrucksHourRow = { hour_start: string; busy: number; free: number };
/** A row of stats_maintenance: completed repair orders of a week (from Sunday) by unit type. */
export type StatsMaintenanceRow = { week_start: string; unit_type: AssetType; orders: number; cost_cents: number };
// ── end Stats charts (Phase 6b) ──
// ── Payroll (Phase 10, migration 0015) ──
export type PayMethod = "per_mile" | "percent";
export type SettlementStatus = "draft" | "approved" | "paid" | "void";
export type PayItemKind = "advance" | "fine" | "deduction" | "reimbursement" | "bonus" | "escrow_refund";
export type SettlementLineKind = "load_pay" | "empty_miles" | "detention" | "escrow" | PayItemKind;
export type DriverPaymentMethod = "ach" | "check" | "cash" | "other";

/** A row of driver_pay_terms: one driver's pay terms. Rates in cents per mile; percents with two decimals. */
export type DriverPayTerms = {
  id: string;
  organization_id: string;
  driver_id: string;
  pay_method: PayMethod;
  loaded_rate_mills: number | null;
  /** Null: empty miles are not paid. */
  empty_rate_mills: number | null;
  pay_percent: number | null;
  percent_includes_fuel: boolean;
  detention_share_pct: number;
  escrow_weekly_cents: number;
  /** Null: no limit. */
  escrow_target_cents: number | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view driver_pay_item_list: a one-off amount with its load's and settlement's numbers. amount_cents is positive; the kind gives the sign. */
export type DriverPayItemRow = {
  id: string;
  organization_id: string;
  driver_id: string;
  kind: PayItemKind;
  item_on: string;
  amount_cents: number;
  note: string | null;
  load_id: string | null;
  load_number: string | null;
  settlement_id: string | null;
  settlement_number: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view driver_settlement_list (payroll:view): one driver's week. */
export type SettlementListRow = {
  id: string;
  organization_id: string;
  /** ST-YYMM-NNNN, issued by the database. */
  settlement_number: string;
  driver_id: string;
  driver_number: string;
  driver_name: string;
  driver_type: DriverType;
  /** The Tuesday, the Monday, the Friday it is paid on. */
  week_start: string;
  week_end: string;
  pay_on: string;
  status: SettlementStatus;
  pay_method: PayMethod;
  loads_count: number;
  loaded_mi: number;
  empty_mi: number;
  linehaul_cents: number;
  fuel_surcharge_cents: number;
  detention_cents: number;
  gross_cents: number;
  adjustments_cents: number;
  earnings_cents: number;
  deductions_cents: number;
  net_cents: number;
  approved_at: string | null;
  paid_on: string | null;
  payment_method: DriverPaymentMethod | null;
  payment_reference: string | null;
  paid_at: string | null;
  sent_at: string | null;
  voided_at: string | null;
  void_note: string | null;
  created_at: string;
  updated_at: string;
  status_rank: number;
};

/** A row of driver_settlement_lines: one line with its formula and its signed amount. */
export type SettlementLine = {
  id: string;
  organization_id: string;
  settlement_id: string;
  sequence: number;
  kind: SettlementLineKind;
  load_id: string | null;
  pay_item_id: string | null;
  load_number: string | null;
  route: string | null;
  delivered_on: string | null;
  description: string | null;
  quantity: number | null;
  rate_mills: number | null;
  pay_percent: number | null;
  base_cents: number | null;
  amount_cents: number;
  is_live: boolean;
};

/** A row of payroll_unsettled(p_org, p_week_start): a driver with something to pay and no settlement of the week. */
export type PayrollUnsettledRow = {
  driver_id: string;
  driver_number: string;
  driver_name: string;
  driver_type: DriverType;
  has_terms: boolean;
  loads_count: number;
  items_count: number;
};

/** A row of payroll_load_options(p_org, p_driver_id): a load the one-off form may name. */
export type PayrollLoadOption = { id: string; load_number: string; status: LoadStatus; route: string };
// ── end Payroll ──
// ── Truck expenses (Phase 11, migration 0016) ──
export type UnitExpenseKind = "fuel" | "def" | "toll" | "scale" | "parking" | "other";
export type UnitExpenseSource = "manual" | "rts" | "ipass" | "fleetone";

/** A row of unit_expenses: one cost of a truck. amount_cents above zero; gallons for fuel (required) and DEF (optional). */
export type UnitExpense = {
  id: string;
  organization_id: string;
  kind: UnitExpenseKind;
  /** A day of the room's zone, not after today there. */
  occurred_on: string;
  truck_id: string;
  driver_id: string | null;
  load_id: string | null;
  amount_cents: number;
  gallons: number | null;
  state: string | null;
  vendor: string | null;
  odometer_mi: number | null;
  notes: string | null;
  source: UnitExpenseSource;
  external_ref: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view unit_expense_list (accounting:view): an expense with its truck number, driver and load number. */
export type UnitExpenseListRow = UnitExpense & {
  truck_unit_number: string;
  driver_number: string | null;
  driver_name: string | null;
  load_number: string | null;
};

/** An open row of fuel_card_lines (migration 0043): a fuel card line whose unit matched no truck yet. */
export type FuelCardOpenLine = {
  id: string;
  external_ref: string;
  occurred_on: string;
  kind: "fuel" | "def";
  unit_label: string;
  driver_name: string | null;
  vendor: string | null;
  city: string | null;
  state: string | null;
  gallons: number;
  amount_cents: number;
  file_name: string;
};

/** A row of expense_options(p_org): a truck or driver the expense form may name. */
export type ExpenseOption = { kind: "truck" | "driver"; id: string; label: string; archived: boolean };

/** A row of stats_expenses: live expenses of a week (from Sunday) and kind; gallons in thousandths. */
export type StatsExpenseRow = { week_start: string; kind: UnitExpenseKind; entries: number; amount_cents: number; gallons_milli: number };
/** A row of stats_expenses_monthly: the same by month (its first day). */
export type StatsExpenseMonthRow = { month_start: string; kind: UnitExpenseKind; entries: number; amount_cents: number; gallons_milli: number };
/**
 * A row of stats_delivering_fuel (0028): a week's (from Sunday) fuel bought by
 * the trucks that delivered at least one load that week (owner decision 2026-11-17).
 */
export type StatsDeliveringFuelRow = { week_start: string; fuel_cents: number };
/** A row of report_truck_costs: a truck's fuel, tolls, other expenses (DEF, scale, parking, other; 0028) and completed repairs of a period. */
export type ReportTruckCostRow = { truck_id: string; unit_number: string | null; fuel_cents: number; toll_cents: number; other_cents: number; maintenance_cents: number };
// ── end Truck expenses ──

// ── Imports (Phase 12, migration 0018) ──
import type { ImportSection } from "@/lib/imports/sections";

/** applying: claimed and being written (0031); the apply's last step makes it applied. */
export type ImportRunStatus = "uploaded" | "previewed" | "applying" | "applied" | "undone";
/**
 * What the apply did with a row. Written: created, filled, updated. Not
 * written: same (already there), not_chosen (unticked), conflict, error,
 * failed (the write was refused). "skipped" is what runs applied before
 * 2026-11-17 stored for every row not written; it is read, never written now.
 */
export type ImportOutcome = "created" | "filled" | "updated" | "same" | "not_chosen" | "conflict" | "error" | "failed" | "skipped";

/** One row of the file as the apply left it (import_runs.result_rows). */
export type ImportResultRow = { row: number; outcome: ImportOutcome; record: string; record_id: string | null; reason: string | null };

/** Counts of an applied run (import_runs.result_counts; older runs have only some keys). */
export type ImportResultCounts = Record<ImportOutcome, number>;

/**
 * What an undo did (import_runs.undo_result). `in_use`: created records left
 * as they are because something uses them now; `by_name`: who undid it, as
 * their name was then. Both are missing on runs undone before 2026-11-17.
 */
export type ImportUndoResult = { restored: number; archived: number; changed_since: string[]; failed: string[]; in_use?: string[]; by_name?: string };

export type ImportRun = {
  id: string;
  organization_id: string;
  section: ImportSection | null;
  status: ImportRunStatus;
  file_name: string;
  file_path: string;
  file_kind: "xlsx" | "csv";
  file_size_bytes: number;
  file_removed_at: string | null;
  row_count: number | null;
  created_by: string | null;
  created_by_name: string;
  applied_at: string | null;
  /** When the apply claimed the run (0031); set from applying on. Optional: rows read before 0031. */
  apply_started_at?: string | null;
  result_counts: Partial<ImportResultCounts>;
  result_rows: ImportResultRow[];
  undone_at: string | null;
  undone_by: string | null;
  undo_result: ImportUndoResult | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
// ── end Imports ──

// ── Fleet board (migration 0040) ──
/** One of the paper kinds fleet_board.papers_due names. */
export type FleetPaperKind = "truck_inspection" | "truck_registration" | "trailer_inspection" | "trailer_registration" | "driver_cdl" | "driver_medical";

/** A row of the view fleet_board: a live truck with its open driver and that driver's open trailer. */
export type FleetBoardRow = {
  id: string;
  organization_id: string;
  unit_number: string;
  plate_number: string | null;
  plate_state: string | null;
  status: TruckStatus;
  ownership: Ownership;
  ownership_label: string | null;
  vendor: string | null;
  notes: string | null;
  safety_notes: string | null;
  archived_at: null;
  has_driver: boolean;
  is_owner_operator: boolean;
  driver_id: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  driver_type: "company" | "owner_operator" | null;
  trailer_id: string | null;
  trailer_unit: string | null;
  trailer_plate: string | null;
  trailer_equipment_type: string | null;
  trailer_type_label: string | null;
  trailer_ownership: string | null;
  trailer_ownership_label: string | null;
  open_repairs: number;
  papers_due: FleetPaperKind[];
  /** 0045: hidden from the working tabs (the hand choice, or Inactive and For sale by status). */
  board_hidden: boolean;
  /** 0045: true when someone chose hide or show by hand. */
  board_hidden_by_hand: boolean;
  /** 0045: the room's board order; null until the first move. */
  board_position: number | null;
  /** 0053: the truck's live tags' ids, by name. */
  tag_ids: string[];
  /** 0053: the truck's live tags, by name. */
  tags: FleetBoardTag[];
};

// ── Fleet tags (migration 0053) ──
/** A tag's palette colour (truck_tags.color); src/lib/fleet/tags.ts maps each to a colour token. */
export type TruckTagColor = "blue" | "teal" | "green" | "yellow" | "orange" | "red" | "pink" | "violet" | "gray";

/** A tag as fleet_board.tags carries it. */
export type FleetBoardTag = { id: string; name: string; color: TruckTagColor };

/** A row of truck_tags (0053): the room's own tag. A live name is unique in the room whatever its case. */
export type TruckTag = {
  id: string;
  organization_id: string;
  name: string;
  color: TruckTagColor;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of truck_tag_links (0053): a tag on a truck; a removed tag is an archived link. */
export type TruckTagLink = {
  id: string;
  organization_id: string;
  truck_id: string;
  tag_id: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * A row of truck_trailer_hooks (0054): a trailer hooked to a truck. An open hook has no ended_at;
 * a truck and a trailer each have at most one. Written only by hook_trailer, unhook_trailer and the
 * archive triggers; closed rows are the history.
 */
export type TruckTrailerHook = {
  id: string;
  organization_id: string;
  truck_id: string;
  trailer_id: string;
  started_at: string;
  ended_at: string | null;
  created_by: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of fleet_board_layout (0045): the room's hand choice and order of one truck on the board. */
export type FleetBoardLayout = {
  id: string;
  organization_id: string;
  truck_id: string;
  hidden: boolean | null;
  position: number | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view fleet_unattached_trailers: a live trailer not on a truck (no open assignment, or held by a driver without a truck). */
export type FleetUnattachedTrailerRow = {
  id: string;
  organization_id: string;
  unit_number: string;
  status: string;
  plate_number: string | null;
  plate_state: string | null;
  equipment_type: string;
  type_label: string | null;
  ownership: string;
  ownership_label: string | null;
  /** The driver holding the trailer when it is not on a truck; null for a loose trailer. */
  driver_id: string | null;
  driver_name: string | null;
  archived_at: null;
  home_place_id: string | null;
  home_yard_name: string | null;
};

/** A row of the view fleet_assignment_history: one assignment period of a truck or trailer. */
export type FleetAssignmentHistoryRow = {
  id: string;
  organization_id: string;
  started_at: string;
  ended_at: string | null;
  asset_type: "truck" | "trailer";
  truck_id: string | null;
  trailer_id: string | null;
  unit_number: string | null;
  driver_id: string | null;
  driver_name: string | null;
  assigned_by_name: string | null;
  note: string | null;
  archived_at: null;
  /** 0056: on a trailer's hook period (asset_type trailer, no truck_id, no driver), the truck it was hooked to. */
  hooked_truck_id: string | null;
  hooked_truck_unit: string | null;
};
// ── end Fleet board ──

// ── Trips (0046) ──
export type Trip = {
  id: string;
  organization_id: string;
  trip_number: string;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TripStopOrder = {
  id: string;
  organization_id: string;
  trip_id: string;
  stop_id: string;
  position: number;
  created_at: string;
  updated_at: string;
};

export type RateConReadOutcome = "ok" | "refused" | "failed" | "limit";

export type RateConRead = {
  id: string;
  organization_id: string;
  member_id: string | null;
  file_bytes: number;
  pages: number | null;
  outcome: RateConReadOutcome;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
  updated_at: string;
};
// ── end Trips ──

// ── Brokers and notifications (migration 0049) ──
export type NotificationKind =
  | "appointment_soon"
  | "late_risk"
  | "rate_con_missing"
  | "pod_missing"
  | "papers_complete"
  | "pending_charge_added"
  | "pending_charge_waiting"
  | "driver_available"
  | "file_expiring";
export type NotificationModule = "loads" | "dispatch" | "accounting" | "safety";
export type NotificationAudience = "dispatcher" | "module";
export type NotificationEntityType = "load" | "company_file" | "compliance_item" | "driver" | "load_document";

/** A row of public.notifications (server only: the service role writes and reads it). */
export type NotificationRow = {
  id: string;
  organization_id: string;
  user_id: string;
  kind: NotificationKind;
  module: NotificationModule;
  audience: NotificationAudience;
  entity_type: NotificationEntityType;
  entity_id: string;
  load_id: string | null;
  title: string;
  body: string;
  href: string;
  dedupe_key: string;
  due_at: string;
  read_at: string | null;
  pushed_at: string | null;
  resolved_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of public.notification_inbox: the caller's own notices they may still read. */
export type NotificationInboxRow = Pick<NotificationRow, "id" | "organization_id" | "kind" | "entity_type" | "entity_id" | "load_id" | "title" | "body" | "href" | "due_at" | "read_at" | "resolved_at" | "created_at">;

export type CustomerStatsRow = {
  period: "90d" | "all";
  loads: number;
  gross_cents: number;
  loaded_tenths: number;
  all_tenths: number;
  avg_days_to_pay: number | null;
  open_cents: number;
};

export type NotificationSettings = { muted_kinds: NotificationKind[]; push_enabled: boolean };
// ── end Brokers and notifications ──

// ── Home time (0051) ──
/** A row of public.driver_home_time: a driver's home period, calendar days in the room's zone, both ends included. Written only through save_driver_home_time and archive_driver_home_time. */
export type DriverHomeTimeRow = {
  id: string;
  organization_id: string;
  driver_id: string;
  starts_on: string;
  ends_on: string;
  note: string | null;
  created_by: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A row of the view driver_board_state: the facts the planner's driver status is computed from. The load columns are null without loads:view. */
export type DriverBoardStateRow = {
  driver_id: string;
  organization_id: string;
  truck_id: string | null;
  truck_status: TruckStatus | null;
  truck_in_repair: boolean;
  current_load_id: string | null;
  current_load_status: LoadStatus | null;
  last_delivered_at: string | null;
  home_starts_on: string | null;
  home_ends_on: string | null;
  location_label: string | null;
  located_at: string | null;
};

/** Arguments of save_driver_home_time (p_id null creates a period); returns the period's id. */
export type SaveDriverHomeTimeArgs = { p_org: string; p_id: string | null; p_driver: string; p_starts: string; p_ends: string; p_note: string | null };
// ── end Home time ──
