// Test fixtures of the load form (form-model.test.ts, load-form.test.tsx). Fictional data.
import type { LoadCharge, LoadListRow, LoadStopView } from "@/types/database";
import type { LoadDetail, LoadFormOptions, PlaceOption } from "./types";

/** Driver D-101 holds truck T1031 (last drop Chicago) and trailer R27721. */
export function fixtureOptions(): LoadFormOptions {
  return {
    drivers: [
      { id: "D-101", name: "Marcus Hill", driver_number: "101", truck_id: "T1031", trailer_id: "R27721", fleet_manager_member_id: "M-2" },
      { id: "D-102", name: "Dana Ortiz", driver_number: "102", truck_id: null, trailer_id: null },
    ],
    trucks: [
      { id: "T1031", unit_number: "1031", holder_name: "Marcus Hill", last_drop: { lat: 41.8781, lng: -87.6298 } },
      { id: "T1032", unit_number: "1032", holder_name: null, last_drop: null },
    ],
    trailers: [
      { id: "R27721", unit_number: "27721", holder_name: "Marcus Hill" },
      { id: "R27722", unit_number: "27722", holder_name: null },
    ],
    members: [
      { id: "M-1", name: "Dana Kowal" },
      { id: "M-2", name: "Lee Park" },
    ],
  };
}

export const place: PlaceOption = {
  id: "P",
  name: "Somewhere DC",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  timezone: "America/Chicago",
  lat: 39.7817,
  lng: -89.6501,
  is_banned: false,
};
export const GRV: PlaceOption = { ...place, id: "GRV", name: "Prairie Foods DC", city: "Groveport", state: "OH", zip: "43125", lat: 39.8784, lng: -82.8838, timezone: "America/New_York" };
export const PDX: PlaceOption = { ...place, id: "PDX", name: "Cascade Cold Storage", city: "Portland", state: "OR", zip: "97217", lat: 45.5152, lng: -122.6784, timezone: "America/Los_Angeles" };
export const NOC: PlaceOption = { ...place, id: "NOC", name: "Nowhere Cold Storage", lat: null, lng: null };
export const DEN: PlaceOption = { ...place, id: "DEN", name: "High Plains Market", city: "Denver", state: "CO", zip: "80216", lat: 39.7392, lng: -104.9903, timezone: "America/Denver" };

export function loadRow(o: Partial<LoadListRow> = {}): LoadListRow {
  return {
    id: "L-1",
    organization_id: "ORG",
    co_driver_id: null,
    co_driver_name: null,
    load_number: "2611-00184",
    customer_id: "C-TQL",
    customer_ref: "3142728",
    status: "booked",
    billing_status: "not_ready",
    load_type: "spot",
    dispatcher_member_id: "M-1",
    sales_rep_member_id: null,
    driver_id: null,
    truck_id: null,
    trailer_id: null,
    commodity: "Frozen food",
    weight_lb: 42000,
    loaded_mi: 2443.6,
    empty_mi: null,
    loaded_mi_estimated: true,
    empty_mi_estimated: false,
    notes: null,
    delivered_at: null,
    cancelled_at: null,
    archived_at: null,
    created_at: "2026-11-10T12:00:00.000000+00:00",
    updated_at: "2026-11-10T12:00:00.123456+00:00",
    customer_name: "TQL",
    driver_name: null,
    driver_number: null,
    driver_status: null,
    driver_archived_at: null,
    truck_unit: null,
    truck_archived_at: null,
    trailer_unit: null,
    trailer_archived_at: null,
    truck_status: null,
    trailer_status: null,
    dispatcher_name: "Dana Kowal",
    first_pickup_at: null,
    first_pickup_end: null,
    first_pickup_place_name: null,
    first_pickup_city: null,
    first_pickup_state: null,
    first_pickup_tz: null,
    last_delivery_at: null,
    last_delivery_end: null,
    last_delivery_place_name: null,
    last_delivery_city: null,
    last_delivery_state: null,
    last_delivery_tz: null,
    current_stop_id: null,
    current_stop_sequence: null,
    current_stop_type: null,
    current_stop_place_name: null,
    current_stop_city: null,
    current_stop_state: null,
    current_stop_tz: null,
    current_stop_lat: null,
    current_stop_lng: null,
    current_stop_appointment_start: null,
    current_stop_appointment_end: null,
    stop_count: 2,
    total_cents: 691250,
    linehaul_cents: 650000,
    fuel_surcharge_cents: 41250,
    rate_basis_cents: 691250,
    pending_cents: 0,
    status_rank: 0,
    pod_state: "none",
    ...o,
  };
}

export function stopView(p: PlaceOption, o: Partial<LoadStopView> & Pick<LoadStopView, "id" | "sequence" | "stop_type" | "appointment_start">): LoadStopView {
  return {
    organization_id: "ORG",
    load_id: "L-1",
    place_id: p.id,
    appointment_end: null,
    arrived_at: null,
    departed_at: null,
    reference: null,
    notes: null,
    fcfs: false,
    created_at: "2026-11-10T12:00:00Z",
    updated_at: "2026-11-10T12:00:00Z",
    place_name: p.name,
    place_city: p.city,
    place_state: p.state,
    place_timezone: p.timezone,
    place_lat: p.lat,
    place_lng: p.lng,
    place_is_banned: p.is_banned,
    ...o,
  };
}

export function charge(o: Partial<LoadCharge> & Pick<LoadCharge, "id" | "kind" | "amount_cents">): LoadCharge {
  return { organization_id: "ORG", load_id: "L-1", sequence: 1, description: null, created_at: "2026-11-10T12:00:00Z", updated_at: "2026-11-10T12:00:00Z", ...o };
}

/** A booked two-stop load: Groveport pickup, Portland delivery Mon 07:00–14:00 Pacific; linehaul and fuel. */
export const detail: LoadDetail = {
  load: loadRow(),
  stops: [
    stopView(GRV, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-11T13:00:00Z", appointment_end: "2026-11-11T19:00:00Z", reference: "PU-77" }),
    stopView(PDX, { id: "S-2", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-16T15:00:00Z", appointment_end: "2026-11-16T22:00:00Z" }),
  ],
  charges: [
    charge({ id: "CH-1", kind: "linehaul", amount_cents: 650000 }),
    charge({ id: "CH-2", sequence: 2, kind: "fuel_surcharge", amount_cents: 41250, description: "FSC" }),
  ],
  events: [],
};

/** En route to the receiver: the Groveport pickup visited, Denver the current delivery, Portland later. */
export const enRouteDetail: LoadDetail = {
  load: loadRow({ status: "en_route_to_receiver", driver_id: "D-101", truck_id: "T1031", trailer_id: "R27721", driver_name: "Marcus Hill", truck_unit: "1031", trailer_unit: "27721", stop_count: 3 }),
  stops: [
    stopView(GRV, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-11T13:00:00Z", arrived_at: "2026-11-11T18:42:00Z", departed_at: "2026-11-11T20:10:00Z" }),
    stopView(DEN, { id: "S-2", sequence: 2, stop_type: "delivery", appointment_start: "2026-11-13T15:00:00Z" }),
    stopView(PDX, { id: "S-3", sequence: 3, stop_type: "delivery", appointment_start: "2026-11-16T15:00:00Z" }),
  ],
  charges: [charge({ id: "CH-1", kind: "linehaul", amount_cents: 650000 })],
  events: [],
};
