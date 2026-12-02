// A load's planned route with road legs from Apple, cached per room in
// route_legs (spec 2026-12-01: "A leg older than 90 days is fetched again";
// saving is never slow: Apple gets ROUTE_BUDGET_MS, late legs fall back to the
// straight estimate and are not written). Never throws.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LatLng } from "@/lib/dispatch/distance";
import type { AppleCallOptions } from "@/lib/maps/apple-client";
import { roadLegAnswer, type RoadLeg } from "@/lib/maps/apple-directions";
import { legPairs, plannedLegs, type PlannedLeg, type RouteStop } from "./route";

export const ROUTE_LEG_TTL_DAYS = 90;
/** Apple's share of a save or an estimate, like the live ETA's 2.5 s. */
export const ROUTE_BUDGET_MS = 2500;
const CONCURRENCY = 4;
const DAY_MS = 86_400_000;

export interface RouteOptions {
  budgetMs?: number;
  /** Write Apple's answers to route_legs (default true). */
  write?: boolean;
  /** Ask Apple for legs the cache lacks (default true); false: cache only, missing legs are straight estimates. */
  ask?: boolean;
  call?: AppleCallOptions;
  now?: () => number;
}

type Pair = { from: LatLng; to: LatLng };
type CachedLeg = { id: string; from_lat: number; from_lng: number; to_lat: number; to_lng: number; road_mi: number | null; line: [number, number][] | null; fetched_at: string };

const r4 = (n: number) => Number(Number(n).toFixed(4));
const keyOf = (fromLat: number, fromLng: number, toLat: number, toLng: number) => [fromLat, fromLng, toLat, toLng].map((n) => Number(n).toFixed(4)).join(",");
const pairKey = (p: Pair) => keyOf(p.from.lat, p.from.lng, p.to.lat, p.to.lng);

async function readCache(supabase: SupabaseClient, organizationId: string, pairs: readonly Pair[]): Promise<Map<string, CachedLeg>> {
  const out = new Map<string, CachedLeg>();
  try {
    const { data, error } = await supabase
      .from("route_legs")
      .select("id, from_lat, from_lng, to_lat, to_lng, road_mi, line, fetched_at")
      .eq("organization_id", organizationId)
      .in("from_lat", [...new Set(pairs.map((p) => r4(p.from.lat)))])
      .in("to_lat", [...new Set(pairs.map((p) => r4(p.to.lat)))])
      .limit(pairs.length * 4);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as CachedLeg[]) out.set(keyOf(row.from_lat, row.from_lng, row.to_lat, row.to_lng), row);
  } catch (e) {
    console.warn(`[route] route_legs read failed, legs fetched again: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

/** Runs `tasks` at most `limit` at a time; each result lands at its index. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const out = new Array<T>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

/** Apple's answers for the missing legs within the budget; "late" for any that did not come in time. */
async function askApple(pairs: readonly Pair[], budgetMs: number, call: AppleCallOptions): Promise<(RoadLeg | "none" | null | "late")[]> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"late">((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve("late");
    }, budgetMs);
  });
  const signal = call.signal ? AbortSignal.any([call.signal, abort.signal]) : abort.signal;
  try {
    return await pool(
      pairs.map((p) => () => Promise.race([roadLegAnswer(p.from, p.to, { ...call, signal }), deadline])),
      CONCURRENCY,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function writeCache(supabase: SupabaseClient, organizationId: string, fresh: { pair: Pair; answer: RoadLeg | "none"; cachedId: string | null }[], fetchedAt: string) {
  const values = (a: RoadLeg | "none") => ({ road_mi: a === "none" ? null : a.miles, line: a === "none" ? null : a.line, fetched_at: fetchedAt });
  try {
    const inserts = fresh
      .filter((f) => f.cachedId === null)
      .map((f) => ({ organization_id: organizationId, from_lat: r4(f.pair.from.lat), from_lng: r4(f.pair.from.lng), to_lat: r4(f.pair.to.lat), to_lng: r4(f.pair.to.lng), ...values(f.answer) }));
    if (inserts.length) {
      // Do nothing on a concurrent duplicate: the room's grants allow no update of the key columns.
      const { error } = await supabase.from("route_legs").upsert(inserts, { onConflict: "organization_id,from_lat,from_lng,to_lat,to_lng", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    for (const f of fresh) {
      if (f.cachedId === null) continue;
      const { error } = await supabase.from("route_legs").update(values(f.answer)).eq("id", f.cachedId).eq("organization_id", organizationId);
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    console.warn(`[route] route_legs write failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * The planned legs of a load's stops (and the empty leg from `lastDrop`):
 * cached road legs of the room, Apple for the rest within the budget, the
 * straight estimate for anything without an answer.
 */
export async function routeFor(supabase: SupabaseClient, organizationId: string, stops: readonly RouteStop[], lastDrop: LatLng | null, o: RouteOptions = {}): Promise<PlannedLeg[]> {
  const pairs = legPairs(stops, lastDrop);
  if (!pairs.length) return [];
  const now = (o.now ?? Date.now)();
  const cache = await readCache(supabase, organizationId, pairs);

  const road: (RoadLeg | null)[] = new Array(pairs.length).fill(null);
  const misses = new Map<string, { pair: Pair; cachedId: string | null; indexes: number[] }>();
  pairs.forEach((p, i) => {
    const k = pairKey(p);
    const hit = cache.get(k);
    if (hit && now - Date.parse(hit.fetched_at) < ROUTE_LEG_TTL_DAYS * DAY_MS) {
      road[i] = hit.road_mi === null ? null : { miles: Number(hit.road_mi), line: hit.line ?? [[p.from.lat, p.from.lng], [p.to.lat, p.to.lng]] };
      return;
    }
    const m = misses.get(k);
    if (m) m.indexes.push(i);
    else misses.set(k, { pair: p, cachedId: hit?.id ?? null, indexes: [i] });
  });

  const asked = [...misses.values()];
  if (asked.length && o.ask !== false) {
    const answers = await askApple(asked.map((m) => m.pair), o.budgetMs ?? ROUTE_BUDGET_MS, o.call ?? {});
    const fresh: { pair: Pair; answer: RoadLeg | "none"; cachedId: string | null }[] = [];
    asked.forEach((m, j) => {
      const a = answers[j];
      if (a === null || a === "late") return;
      if (a !== "none") for (const i of m.indexes) road[i] = a;
      fresh.push({ pair: m.pair, answer: a, cachedId: m.cachedId });
    });
    if (fresh.length && o.write !== false) await writeCache(supabase, organizationId, fresh, new Date(now).toISOString());
  }
  return plannedLegs(pairs, road);
}
