// The simulator's world for one room, read with the service client.
//
// Service code bypasses row-level security, so every read here names the room
// (`.eq("organization_id", organizationId)` in the same chain) and reads base
// tables: the owner-rights views (load_stop_list and friends) gate on the
// signed-in user and return nothing to the service role. Every read is paged
// (readAll) with an explicit, total order. A failed read throws: a partial
// world would move trucks to wrong places.

import type { SupabaseClient } from "@supabase/supabase-js";
import { compareTruckLoads } from "@/lib/dispatch/truck-load";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { readAll } from "@/lib/supabase/paged";
import type { LoadStatus } from "@/types/database";
import type { SimLoad, SimStop, SimWorld } from "./simulator";

/** Ids per `.in()` filter: keeps each request URL short. */
const CHUNK = 100;

type TruckRow = { id: string; unit_number: string; vin: string | null };
type DriverRow = { id: string; driver_number: string; first_name: string; last_name: string };
type TrailerRow = { id: string; unit_number: string; status: string };
type TrailerAssignmentRow = { id: string; driver_id: string; trailer_id: string | null };
type AssignmentRow = { id: string; driver_id: string; truck_id: string | null };
type ActiveLoadRow = { id: string; truck_id: string | null; driver_id: string | null; status: LoadStatus; loaded_mi: number | null; empty_mi: number | null };
type DeliveredLoadRow = { id: string; truck_id: string; loaded_mi: number | null; empty_mi: number | null; delivered_at: string | null };
type StopRow = {
  id: string;
  load_id: string;
  sequence: number;
  stop_type: "pickup" | "delivery";
  place_id: string;
  appointment_start: string | null;
  arrived_at: string | null;
  departed_at: string | null;
};
/** A room's load in assigned … at_receiver, with its first pickup (the truck-load rule's inputs). */
export type ActiveLoad = ActiveLoadRow & { firstPickupAt: string | null };
type PlaceRow = { id: string; lat: number | null; lng: number | null; city: string | null; state: string | null };
type EventRow = { id: string; load_id: string; occurred_at: string };

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

async function inChunks<T>(ids: readonly string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (const c of chunks([...new Set(ids)])) out.push(...(await read(c)));
  return out;
}

/** "Chicago, IL": the label of a truck parked at the place (R-2); null without a city. */
const placeLabel = (p: PlaceRow | undefined): string | null => {
  const city = typeof p?.city === "string" ? p.city.trim() : "";
  const state = typeof p?.state === "string" ? p.state.trim() : "";
  return city ? (state ? `${city}, ${state}` : city) : null;
};

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** Stops of the given loads of the room, chunked, each chunk paged by (load_id, sequence). */
function readStops(admin: SupabaseClient, org: string, ids: readonly string[], deliveriesOnly: boolean): Promise<StopRow[]> {
  return inChunks(ids, (chunk) =>
    readAll<StopRow>((from, to) => {
      const q = admin
        .from("load_stops")
        .select("id, load_id, sequence, stop_type, place_id, appointment_start, arrived_at, departed_at")
        .eq("organization_id", org)
        .in("load_id", chunk);
      return (deliveriesOnly ? q.eq("stop_type", "delivery") : q).order("load_id").order("sequence").range(from, to);
    }),
  );
}

/**
 * The room's loads in assigned … at_receiver that have a truck, each with its
 * first pickup, ordered by the truck-load rule (src/lib/dispatch/truck-load.ts:
 * in transit first, then the earliest first pickup, then the id — never
 * updated_at), and their stops. Paged by id: stable while statuses change.
 */
export async function readActiveLoads(admin: SupabaseClient, organizationId: string): Promise<{ loads: ActiveLoad[]; stops: StopRow[] }> {
  const org = organizationId;
  const rows = await readAll<ActiveLoadRow>((from, to) =>
    admin
      .from("loads")
      .select("id, truck_id, driver_id, status, loaded_mi, empty_mi")
      .eq("organization_id", org)
      .in("status", [...ACTIVE_STATUSES])
      .is("archived_at", null)
      .order("id")
      .range(from, to),
  );
  const withTruck = rows.filter((l) => l.truck_id !== null);
  const stops = await readStops(
    admin,
    org,
    withTruck.map((l) => l.id),
    false,
  );
  // First pickup by sequence (the stops come ordered by load and sequence).
  const firstPickup = new Map<string, string | null>();
  for (const s of stops) if (s.stop_type === "pickup" && !firstPickup.has(s.load_id)) firstPickup.set(s.load_id, s.appointment_start ?? null);
  const loads = withTruck.map((l) => ({ ...l, firstPickupAt: firstPickup.get(l.id) ?? null })).sort(compareTruckLoads);
  return { loads, stops };
}

export async function loadSimWorld(admin: SupabaseClient, organizationId: string): Promise<SimWorld> {
  const org = organizationId;

  const trucks = await readAll<TruckRow>((from, to) =>
    admin.from("trucks").select("id, unit_number, vin").eq("organization_id", org).is("archived_at", null).order("id").range(from, to),
  );
  const drivers = await readAll<DriverRow>((from, to) =>
    admin
      .from("drivers")
      .select("id, driver_number, first_name, last_name")
      .eq("organization_id", org)
      .is("archived_at", null)
      .order("id")
      .range(from, to),
  );
  // Open truck assignments: at most one per driver and per truck (the 0005 constraints).
  const assignments = await readAll<AssignmentRow>((from, to) =>
    admin
      .from("equipment_assignments")
      .select("id, driver_id, truck_id")
      .eq("organization_id", org)
      .eq("asset_type", "truck")
      .is("ended_at", null)
      .order("id")
      .range(from, to),
  );
  const trailers = await readAll<TrailerRow>((from, to) =>
    admin.from("trailers").select("id, unit_number, status").eq("organization_id", org).is("archived_at", null).order("id").range(from, to),
  );
  const trailerAssignments = await readAll<TrailerAssignmentRow>((from, to) =>
    admin
      .from("equipment_assignments")
      .select("id, driver_id, trailer_id")
      .eq("organization_id", org)
      .eq("asset_type", "trailer")
      .is("ended_at", null)
      .order("id")
      .range(from, to),
  );
  // In the truck-load rule's order: the simulator drives each truck's first load by that rule.
  const { loads: active, stops: activeStops } = await readActiveLoads(admin, org);
  const delivered = await readAll<DeliveredLoadRow>((from, to) =>
    admin
      .from("loads")
      .select("id, truck_id, loaded_mi, empty_mi, delivered_at")
      .eq("organization_id", org)
      .eq("status", "delivered")
      .is("archived_at", null)
      .not("truck_id", "is", null)
      .order("id")
      .range(from, to),
  );

  // Miles of earlier loads, and each truck's latest delivered load.
  const odometerBaseMi: Record<string, number> = {};
  const latestDelivered = new Map<string, DeliveredLoadRow>();
  for (const l of delivered) {
    const miles = (num(l.loaded_mi) ?? 0) + (num(l.empty_mi) ?? 0);
    odometerBaseMi[l.truck_id] = Math.round(((odometerBaseMi[l.truck_id] ?? 0) + miles) * 10) / 10;
    const prev = latestDelivered.get(l.truck_id);
    const key = (x: DeliveredLoadRow) => `${x.delivered_at ?? ""}|${x.id}`;
    if (!prev || key(l) > key(prev)) latestDelivered.set(l.truck_id, l);
  }

  const crewed = active.filter((l): l is ActiveLoad & { truck_id: string; driver_id: string } => l.truck_id !== null && l.driver_id !== null);
  const activeIds = crewed.map((l) => l.id);
  const lastIds = [...latestDelivered.values()].map((l) => l.id);
  const lastStops = await readStops(admin, org, lastIds, true);

  const places = await inChunks([...activeStops, ...lastStops].map((s) => s.place_id), (chunk) =>
    readAll<PlaceRow>((from, to) => admin.from("places").select("id, lat, lng, city, state").eq("organization_id", org).in("id", chunk).order("id").range(from, to)),
  );
  const placeById = new Map(places.map((p) => [p.id, p]));

  // startedAt: the latest step to en_route_to_shipper (a step back and forward again restarts the trip).
  const starts = await inChunks(activeIds, (chunk) =>
    readAll<EventRow>((from, to) =>
      admin
        .from("load_status_events")
        .select("id, load_id, occurred_at")
        .eq("organization_id", org)
        .eq("field", "status")
        .eq("to_status", "en_route_to_shipper")
        .in("load_id", chunk)
        .order("load_id")
        .order("occurred_at")
        .order("id")
        .range(from, to),
    ),
  );
  const startedAt = new Map<string, string>();
  for (const e of starts) {
    const prev = startedAt.get(e.load_id);
    if (!prev || Date.parse(e.occurred_at) >= Date.parse(prev)) startedAt.set(e.load_id, e.occurred_at);
  }

  const stopsByLoad = new Map<string, StopRow[]>();
  for (const s of activeStops) {
    const list = stopsByLoad.get(s.load_id);
    if (list) list.push(s);
    else stopsByLoad.set(s.load_id, [s]);
  }
  const simStop = (s: StopRow): SimStop => {
    const p = placeById.get(s.place_id);
    return { lat: num(p?.lat), lng: num(p?.lng), label: placeLabel(p), arrived_at: s.arrived_at, departed_at: s.departed_at };
  };
  const loads: SimLoad[] = crewed.map((l) => ({
    id: l.id,
    truckId: l.truck_id,
    driverId: l.driver_id,
    status: l.status,
    startedAt: startedAt.get(l.id) ?? null,
    firstPickupAt: l.firstPickupAt,
    // What odometerBaseMi gains for this load once it is delivered (the same sum as below).
    odometerMi: Math.round(((num(l.loaded_mi) ?? 0) + (num(l.empty_mi) ?? 0)) * 10) / 10,
    stops: (stopsByLoad.get(l.id) ?? []).sort((a, b) => a.sequence - b.sequence).map(simStop),
  }));

  // lastDrops: the last delivery stop (highest sequence) of each truck's latest delivered load.
  const lastDrops: SimWorld["lastDrops"] = {};
  for (const [truckId, load] of latestDelivered) {
    const drops = lastStops.filter((s) => s.load_id === load.id).sort((a, b) => b.sequence - a.sequence);
    const p = drops.length ? placeById.get(drops[0].place_id) : undefined;
    const lat = num(p?.lat);
    const lng = num(p?.lng);
    if (lat !== null && lng !== null) lastDrops[truckId] = { lat, lng, label: placeLabel(p) };
  }

  const truckOfDriver = new Map<string, string>();
  for (const a of assignments) if (a.truck_id) truckOfDriver.set(a.driver_id, a.truck_id);

  const driverOfTrailer = new Map<string, string>();
  for (const a of trailerAssignments) if (a.trailer_id) driverOfTrailer.set(a.trailer_id, a.driver_id);

  return {
    trailers: trailers.map((r) => ({
      id: r.id,
      unit_number: r.unit_number,
      status: r.status,
      holderTruckId: truckOfDriver.get(driverOfTrailer.get(r.id) ?? "") ?? null,
    })),
    trucks: trucks.map((t) => ({ id: t.id, unit_number: t.unit_number, vin: t.vin })),
    drivers: drivers.map((d) => ({
      id: d.id,
      driver_number: d.driver_number,
      name: `${d.first_name} ${d.last_name}`.trim(),
      truckId: truckOfDriver.get(d.id) ?? null,
    })),
    loads,
    lastDrops,
    odometerBaseMi,
  };
}
