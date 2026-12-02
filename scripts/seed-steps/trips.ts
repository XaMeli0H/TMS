// Seed step: one trip (migration 0046), demo room only.
//
// Two booked demo loads (3148201, then JBH-60231, picked up after the first is
// delivered) combined through the product's own functions, signed in as the
// demo dispatcher: create_trip (crew, size and open-load checks, number,
// default stop order), then save_trip_plan (checks the order, writes the miles).
// The loads do not overlap in time, so each keeps its own loaded miles; the leg
// from the first load's drop to the second's pickup is the second load's empty
// miles (legShares' rule), estimated as the load form does, null when too far.
// recalcTrip itself is not run: it is server code that asks Apple for the route.
//
// Idempotent: when either load is missing, closed or already in a trip the
// step does nothing. A failure after create_trip stops the seed and leaves the
// trip with its default order and the loads' own miles.
import type { SupabaseClient } from "@supabase/supabase-js";
import { estimateEmptyMiles } from "@/lib/loads/miles";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { must, type SeedContext } from "./context";
import { DISPATCH, signedIn } from "./documents";
import type { Foundation } from "./foundation";
import type { Loads } from "./loads";

/** The two loads, in trip order. */
const TRIP_REFS = ["3148201", "JBH-60231"] as const;

type LoadRow = { id: string; trip_id: string | null; status: string; archived_at: string | null; loaded_mi: number | null; empty_mi: number | null; loaded_mi_estimated: boolean; empty_mi_estimated: boolean };
type StopRow = { id: string; load_id: string; sequence: number; place_id: string };
type PlaceRow = { id: string; lat: number | null; lng: number | null };

async function seedRoom(ctx: SeedContext, admin: SupabaseClient, org: string, name: string, ids: readonly string[]): Promise<void> {
  const loads = must(
    await admin.from("loads").select("id, trip_id, status, archived_at, loaded_mi, empty_mi, loaded_mi_estimated, empty_mi_estimated").eq("organization_id", org).in("id", ids).order("id"),
    `trip loads of ${name}`,
  ) as LoadRow[];
  if (loads.length !== ids.length || loads.some((l) => l.trip_id !== null || l.archived_at !== null || l.status === "delivered" || l.status === "cancelled")) return;

  const stops = must(
    await admin.from("load_stops").select("id, load_id, sequence, place_id").eq("organization_id", org).in("load_id", [...ids]).order("load_id").order("sequence"),
    `trip stops of ${name}`,
  ) as StopRow[];
  const places = must(
    await admin.from("places").select("id, lat, lng").eq("organization_id", org).in("id", [...new Set(stops.map((s) => s.place_id))]).order("id"),
    `trip places of ${name}`,
  ) as PlaceRow[];
  const at = new Map(places.map((p) => [p.id, p]));
  const coord = (s: StopRow | undefined) => {
    const p = s ? at.get(s.place_id) : undefined;
    return p && p.lat !== null && p.lng !== null ? { lat: Number(p.lat), lng: Number(p.lng) } : null;
  };
  const firstOf = (id: string) => stops.find((s) => s.load_id === id && s.sequence === 1);
  const lastOf = (id: string) => stops.filter((s) => s.load_id === id).at(-1);
  const pickup = coord(firstOf(ids[1]));
  const empty = pickup ? estimateEmptyMiles(coord(lastOf(ids[0])), pickup) : null;

  const office = await signedIn(DISPATCH);
  const made = must(await office.rpc("create_trip", { p_org: org, p_load_ids: [...ids] }), `trip of ${name}`) as { trip_id: string; trip_number: string };
  const trip = must(await admin.from("trips").select("updated_at").eq("organization_id", org).eq("id", made.trip_id).single(), `trip row of ${name}`) as { updated_at: string };
  const order = must(
    await admin.from("trip_stop_order").select("stop_id, position").eq("organization_id", org).eq("trip_id", made.trip_id).order("position"),
    `trip stop order of ${name}`,
  ) as { stop_id: string }[];
  const miles = loads.map((l) => ({
    load_id: l.id,
    loaded_mi: l.loaded_mi,
    loaded_mi_estimated: l.loaded_mi_estimated,
    empty_mi: l.id === ids[1] ? empty : l.empty_mi,
    empty_mi_estimated: l.id === ids[1] ? empty !== null : l.empty_mi_estimated,
  }));
  must(
    await office.rpc("save_trip_plan", { p_org: org, p_trip_id: made.trip_id, p_expected_updated_at: trip.updated_at, p_order: order.map((o) => o.stop_id), p_miles: miles }),
    `trip plan of ${name}`,
  );
  ctx.created(`trip ${made.trip_number} of 2 loads in ${name}`);
}

/** Demo room: one trip of two booked loads. */
export async function seedTripsStep(ctx: SeedContext, foundation: Foundation, loads: Loads): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id, name } = foundation.rooms[room.key];
  const found = TRIP_REFS.map((ref) => loads[room.key].loads[ref]?.id);
  if (found.some((x) => x === undefined)) return;
  await seedRoom(ctx, ctx.svc, id, name, found as string[]);
}
