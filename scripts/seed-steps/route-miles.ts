// Seed step: route miles (migration 0044, spec 2026-12-01), demo room only.
//
// Fictional road legs for three demo lanes (the first pickup to the last
// delivery of three delivered loads, so the cards draw a road line without
// Apple), and actual miles on two delivered loads: one as the odometer would
// write it, one typed by hand (actual_mi_manual). Written with the service key,
// as the odometer fill writes them.
//
// Idempotent and never overwriting: a leg already cached is kept, and a load
// that has an actual value or a typed one is left alone.
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEMO_ROOMS } from "../seed-data/foundation";
import { must, type SeedContext } from "./context";
import type { Foundation } from "./foundation";
import type { Loads } from "./loads";

type LoadRow = { id: string; loaded_mi: number | null; empty_mi: number | null; actual_loaded_mi: number | null; actual_empty_mi: number | null; actual_mi_manual: boolean };
type StopRow = { load_id: string; sequence: number; stop_type: string; place_id: string };
type PlaceRow = { id: string; lat: number | null; lng: number | null };

/** Delivered loads looked at (some may lack planned miles). */
const CANDIDATES = 20;

const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
const r1 = (v: number) => Math.round(v * 10) / 10;

async function seedRoom(ctx: SeedContext, admin: SupabaseClient, org: string, name: string, loadIds: readonly string[]): Promise<void> {
  if (loadIds.length === 0) return;
  const loads = must(
    await admin.from("loads").select("id, loaded_mi, empty_mi, actual_loaded_mi, actual_empty_mi, actual_mi_manual").eq("organization_id", org).in("id", loadIds).order("id"),
    `delivered loads of ${name}`,
  ) as LoadRow[];
  const byId = new Map(loads.map((l) => [l.id, l]));
  const ordered = loadIds.map((id) => byId.get(id)).filter((l): l is LoadRow => l !== undefined && l.loaded_mi !== null);

  // Road legs for three lanes.
  const lanes = ordered.slice(0, 3);
  const stops = must(
    await admin.from("load_stops").select("load_id, sequence, stop_type, place_id").eq("organization_id", org).in("load_id", lanes.map((l) => l.id)).order("load_id").order("sequence"),
    `stops of ${name}`,
  ) as StopRow[];
  const places = must(
    await admin.from("places").select("id, lat, lng").eq("organization_id", org).in("id", [...new Set(stops.map((s) => s.place_id))]).order("id"),
    `places of ${name}`,
  ) as PlaceRow[];
  const at = new Map(places.map((p) => [p.id, p]));
  const legs = lanes.flatMap((l) => {
    const own = stops.filter((s) => s.load_id === l.id);
    const a = at.get(own.find((s) => s.stop_type === "pickup")?.place_id ?? "");
    const b = at.get([...own].reverse().find((s) => s.stop_type === "delivery")?.place_id ?? "");
    if (!a || !b || a.lat === null || a.lng === null || b.lat === null || b.lng === null || a.id === b.id) return [];
    const mid: [number, number] = [r4((a.lat + b.lat) / 2 + 0.35), r4((a.lng + b.lng) / 2)];
    return [{ organization_id: org, from_lat: r4(a.lat), from_lng: r4(a.lng), to_lat: r4(b.lat), to_lng: r4(b.lng), road_mi: l.loaded_mi, line: [[r4(a.lat), r4(a.lng)], mid, [r4(b.lat), r4(b.lng)]], fetched_at: new Date().toISOString() }];
  });
  if (legs.length > 0) {
    const added = must(
      await admin.from("route_legs").upsert(legs, { onConflict: "organization_id,from_lat,from_lng,to_lat,to_lng", ignoreDuplicates: true }).select("id"),
      `road legs of ${name}`,
    ) as { id: string }[];
    if (added.length > 0) ctx.created(`${added.length} road leg${added.length === 1 ? "" : "s"} in ${name}`);
  }

  // Actual miles: the first load as from the odometer, the second typed by hand; none once any has a value (a later run).
  if (ordered.some((l) => l.actual_loaded_mi !== null || l.actual_empty_mi !== null || l.actual_mi_manual)) return;
  const untouched = ordered;
  const writes: { load: LoadRow; patch: Record<string, unknown> }[] = [];
  const auto = untouched[0];
  if (auto) writes.push({ load: auto, patch: { actual_loaded_mi: r1(auto.loaded_mi! * 1.03), actual_empty_mi: auto.empty_mi === null ? null : r1(auto.empty_mi * 1.08), actual_mi_checked_at: new Date().toISOString() } });
  const typed = untouched[1];
  if (typed) writes.push({ load: typed, patch: { actual_loaded_mi: r1(typed.loaded_mi! + 14), actual_empty_mi: r1((typed.empty_mi ?? 30) + 6), actual_mi_manual: true } });
  for (const w of writes) {
    const done = must(
      await admin.from("loads").update(w.patch).eq("organization_id", org).eq("id", w.load.id).is("actual_loaded_mi", null).eq("actual_mi_manual", false).select("id"),
      `actual miles of ${name}`,
    ) as { id: string }[];
    if (done.length !== 1) throw new Error(`actual miles of ${name}: expected one load, updated ${done.length}`);
  }
  if (writes.length > 0) ctx.created(`actual miles on ${writes.length} load${writes.length === 1 ? "" : "s"} in ${name}`);
}

/** Demo room: road legs for three delivered lanes and actual miles on two delivered loads. */
export async function seedRouteMilesStep(ctx: SeedContext, foundation: Foundation, loads: Loads): Promise<void> {
  const room = DEMO_ROOMS.find((r) => r.key === "demo")!;
  const { id, name } = foundation.rooms[room.key];
  const delivered = Object.entries(loads[room.key].loads)
    .filter(([, l]) => l.status === "delivered" && l.truckId !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, l]) => l.id)
    // Three lanes and two actual-miles loads are needed; a short list keeps the `in` filter's URL short.
    .slice(0, CANDIDATES);
  await seedRoom(ctx, ctx.svc, id, name, delivered);
}
