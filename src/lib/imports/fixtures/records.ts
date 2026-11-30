// Fictional records of one room for the import tests (Phase 12). Every name,
// number and address is made up.
import type { StoredRecord } from "../match";

export const ORG = "00000000-0000-4000-8000-00000000000a";
export const V1 = "2026-11-01T10:00:00.123456+00:00";

let n = 0;
/** A fresh record id: 00000000-0000-4000-8000-0000000001xx. */
export const rid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

const base = (over: Record<string, unknown>): StoredRecord => ({ id: rid(), organization_id: ORG, archived_at: null, updated_at: V1, ...over }) as StoredRecord;

export function truck(over: Record<string, unknown> = {}): StoredRecord {
  return base({
    unit_number: "1031",
    status: "active",
    vin: null,
    make: "Volvo",
    model: null,
    year: 2020,
    plate_number: null,
    plate_state: null,
    ownership: "owned",
    ownership_option_id: null,
    vendor: null,
    odometer_mi: null,
    annual_inspection_expires_on: null,
    registration_expires_on: null,
    registration_no_expiry: false,
    external_vehicle_id: null,
    eld_mac_address: null,
    toll_device_number: null,
    notes: null,
    ...over,
  });
}

export function trailer(over: Record<string, unknown> = {}): StoredRecord {
  return base({
    unit_number: "T-501",
    status: "active",
    equipment_type: "dry_van",
    equipment_type_option_id: null,
    vin: null,
    make: "Wabash",
    year: 2019,
    plate_number: null,
    plate_state: null,
    ownership: "owned",
    ownership_option_id: null,
    vendor: null,
    length_ft: 53,
    annual_inspection_expires_on: null,
    registration_expires_on: null,
    registration_no_expiry: false,
    notes: null,
    ...over,
  });
}

export function driver(over: Record<string, unknown> = {}): StoredRecord {
  return base({
    driver_number: "D-104",
    first_name: "Ray",
    last_name: "Okafor",
    status: "active",
    driver_type: "company",
    phone: null,
    email: null,
    team_id: null,
    fleet_manager_member_id: null,
    cdl_number: null,
    cdl_state: null,
    cdl_expires_on: null,
    medical_card_expires_on: null,
    hired_on: "2024-02-01",
    terminated_on: null,
    home_city: null,
    home_state: null,
    external_driver_id: null,
    notes: null,
    ...over,
  });
}

export function customer(over: Record<string, unknown> = {}): StoredRecord {
  return base({
    name: "Prairie Freight Brokers",
    status: "active",
    mc_number: "12345",
    dot_number: null,
    contact_name: null,
    phone: null,
    email: null,
    billing_email: null,
    address_line1: null,
    city: null,
    state: null,
    zip: null,
    payment_terms_days: 30,
    notes: null,
    ...over,
  });
}

export function place(over: Record<string, unknown> = {}): StoredRecord {
  return base({
    name: "Lakeside Cold Storage",
    address_line1: "400 Example Rd",
    city: "Joliet",
    state: "IL",
    zip: "60431",
    lat: null,
    lng: null,
    timezone: "America/Chicago",
    geofence_radius_m: 500,
    is_banned: false,
    overnight_parking: "unknown",
    tags: [],
    notes: null,
    ...over,
  });
}
