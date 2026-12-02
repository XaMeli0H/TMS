// Road miles from Apple's Maps Server API (automobile routing; truck routing
// is out of scope). Server only. What leaves the server: the truck's position
// rounded to 2 decimals (about 1 km) and the stop's coordinates rounded to 4
// decimals; no names, no ids. Nothing here ever throws to the caller: any
// failure (not configured, HTTP error, timeout, odd body, implausible value)
// is a null for that pair, and the ETA falls back to the straight line.
// The cache and the per-call cap are in this process's memory (each server
// instance has its own); the access token, the 429 back-off, the daily call
// budget and the host allow-list are apple-client.ts's, shared with search
// and directions.
//
// Apple facts (developer.apple.com, Apple Maps Server API, checked 2026-11-15):
//   * GET https://maps-api.apple.com/v1/token with `Authorization: Bearer
//     <server token>` answers { accessToken, expiresInSeconds } (1800 in the
//     example); the server token is an ES256 JWT with scope "server_api" and
//     no origin (signServerToken in apple-token.ts).
//   * GET https://maps-api.apple.com/v1/etas?origin=lat,lng&destinations=
//     lat,lng|lat,lng&transportType=Automobile: at most 10 destinations;
//     answers { etas: [{ destination, transportType, distanceMeters,
//     expectedTravelTimeSeconds, staticTravelTimeSeconds }] }.
//   * 400, 401, 429 (daily quota of 25,000 service calls per team, shared
//     with MapKit JS), 500. A Retry-After header is not documented: it is
//     honoured when present, else 5 minutes.
import "server-only";
import { greatCircleMiles, isLatLng, type LatLng } from "@/lib/dispatch/distance";
import {
  appleBackingOff,
  appleCall,
  appleServerEnabled,
  resetAppleClientState,
  type AppleCallOptions,
  type Env,
} from "./apple-client";

// Kept here for the existing callers and tests; they live in apple-client.ts.
export { APPLE_MAPS_HOSTS, DEFAULT_BACKOFF_MS, DEFAULT_DAILY_CALLS, DEFAULT_REQUEST_TIMEOUT_MS, isAppleUrl, roadEtaConfig, roadEtaMode } from "./apple-client";

/** Apple's documented limit of destinations per /v1/etas call. */
export const MAX_DESTINATIONS = 10;
export const DEFAULT_BUDGET_MS = 2500;
/** Uncached pairs looked up per call; the rest resolve to null (straight line). */
export const DEFAULT_MAX_LOOKUPS = 40;
export const CACHE_MAX = 2000;
export const CACHE_TTL_MS = 10 * 60_000;
/** Answers kept per destination (from different origins); the oldest goes first. */
export const PER_DESTINATION = 4;
/** A cached answer serves a truck whose position is within this many great-circle miles of the answer's origin. */
export const REUSE_RADIUS_MI = 15;
/** Below this many miles to the stop the answer is not scaled (see scaledHit). */
export const NEAR_MI = 1;
export const NEGATIVE_TTL_MS = 2 * 60_000;
const WARN_EVERY_MS = 60_000;
const CONCURRENCY = 4;
const METERS_PER_MILE = 1609.344;
/**
 * Plausible road miles against the great circle between the points Apple saw:
 * at least 0.9× (less 1 mi of slack for snapping to a road), at most 6× (plus
 * 5 mi: a short hop around a block or a river).
 */
export const MIN_RATIO = 0.9;
export const MAX_RATIO = 6;
const LOW_SLACK_MI = 1;
const HIGH_SLACK_MI = 5;

/** Road estimates on and Apple configured (the one switch of apple-client.ts). */
export function roadEtaEnabled(env: Env = process.env): boolean {
  return appleServerEnabled(env);
}

export type RoadPair = { from: LatLng; to: LatLng };

export interface RoadMilesOptions {
  fetch?: typeof fetch;
  /** Milliseconds since the epoch: cache ages, token expiry, back-off, warnings. */
  now?: () => number;
  env?: Env;
  budgetMs?: number;
  requestTimeoutMs?: number;
  maxLookups?: number;
  /** Apple calls per UTC day for this process (default DEFAULT_DAILY_CALLS). */
  dailyCalls?: number;
  /** Receives the one-line warning (default console.warn). */
  warn?: (line: string) => void;
}

/**
 * One answer for a destination: the origin Apple measured from (the rounded
 * truck position), the road miles (null: a failure) and when it expires.
 */
type Entry = { origin: LatLng; miles: number | null; expiresAt: number };
/** By destination (4 decimals), least recently used first; at most PER_DESTINATION entries each, CACHE_MAX in all. */
const cache = new Map<string, Entry[]>();
let cacheCount = 0;
let lastWarnAt = Number.NEGATIVE_INFINITY;

/** Forget the cache, the warning clock and the shared Apple client state (tests). */
export function resetRoadMilesState(): void {
  cache.clear();
  cacheCount = 0;
  lastWarnAt = Number.NEGATIVE_INFINITY;
  resetAppleClientState();
}

/** Entries in the cache, all destinations together (tests). */
export function roadMilesCacheSize(): number {
  return cacheCount;
}

/** The destination's live entries (expired ones dropped), touched as most recently used. */
function liveEntries(dest: string, t: number): Entry[] {
  const list = cache.get(dest);
  if (!list) return [];
  const live = list.filter((e) => e.expiresAt > t);
  cacheCount -= list.length - live.length;
  cache.delete(dest);
  if (live.length) cache.set(dest, live);
  return live;
}

/**
 * A cached entry's miles for a truck at `from`, or undefined when it does not
 * serve: the answer is scaled by the ratio of great circles (the road keeps its
 * shape a few miles back along it). Near the stop scaling is meaningless, so
 * within NEAR_MI of it (from either origin) the answer serves as is only when
 * the origins are within NEAR_MI of each other. A scaled value must still be
 * plausible.
 */
export function scaledHit(cached: { origin: LatLng; miles: number }, from: LatLng, to: LatLng): number | undefined {
  const gcCached = greatCircleMiles(cached.origin, to);
  const gcNow = greatCircleMiles(from, to);
  if (gcCached < NEAR_MI || gcNow < NEAR_MI) return greatCircleMiles(cached.origin, from) <= NEAR_MI ? cached.miles : undefined;
  const miles = (cached.miles * gcNow) / gcCached;
  return plausibleRoadMiles(miles, from, to) ?? undefined;
}

/**
 * From the cache for a truck at `from` going to `dest`: road miles (a usable
 * answer within REUSE_RADIUS_MI, the nearest first), null (a recent failure
 * within that radius and no usable answer), or undefined (a miss).
 */
function cacheGet(from: LatLng, dest: string, t: number): number | null | undefined {
  const to = point(dest);
  const near = liveEntries(dest, t)
    .map((e) => ({ e, d: greatCircleMiles(e.origin, from) }))
    .filter((x) => x.d <= REUSE_RADIUS_MI)
    .sort((a, b) => a.d - b.d);
  for (const { e } of near) {
    if (e.miles === null) continue;
    const m = scaledHit({ origin: e.origin, miles: e.miles }, from, to);
    if (m !== undefined) return m;
  }
  return near.some(({ e }) => e.miles === null) ? null : undefined;
}

function cacheSet(origin: string, dest: string, miles: number | null, t: number): void {
  const o = point(origin);
  const list = liveEntries(dest, t);
  // A newer answer from the same origin replaces the older one.
  const kept = list.filter((e) => e.origin.lat !== o.lat || e.origin.lng !== o.lng);
  kept.push({ origin: o, miles, expiresAt: t + (miles === null ? NEGATIVE_TTL_MS : CACHE_TTL_MS) });
  // Oldest first out: entries are in insertion order, so the front is the oldest.
  while (kept.length > PER_DESTINATION) kept.shift();
  cacheCount += kept.length - list.length;
  cache.delete(dest);
  cache.set(dest, kept);
  while (cacheCount > CACHE_MAX) {
    const [lruKey, lruList] = cache.entries().next().value as [string, Entry[]];
    lruList.shift();
    cacheCount--;
    if (lruList.length === 0) cache.delete(lruKey);
  }
}

const fixed = (p: LatLng, d: number) => `${p.lat.toFixed(d)},${p.lng.toFixed(d)}`;
const point = (s: string): LatLng => {
  const [lat, lng] = s.split(",").map(Number);
  return { lat, lng };
};

/** Road miles (from Apple's meters) that agree with the geometry, else null. */
export function plausibleMiles(meters: unknown, from: LatLng, to: LatLng): number | null {
  if (typeof meters !== "number" || !Number.isFinite(meters) || meters < 0) return null;
  return plausibleRoadMiles(meters / METERS_PER_MILE, from, to);
}

function plausibleRoadMiles(miles: number, from: LatLng, to: LatLng): number | null {
  if (!Number.isFinite(miles) || miles < 0) return null;
  const gc = greatCircleMiles(from, to);
  if (miles < MIN_RATIO * gc - LOW_SLACK_MI || miles > MAX_RATIO * gc + HIGH_SLACK_MI) return null;
  return miles;
}

type Miss = { key: string; origin: string; dest: string; idx: number[] };

type Eta = { distanceMeters?: unknown; destination?: { latitude?: unknown; longitude?: unknown } };

/** Each requested destination's eta: by echoed coordinates, else by position when the counts agree. */
function matchEtas(etas: Eta[], dests: LatLng[]): (Eta | null)[] {
  const echoed = etas.every((e) => e && typeof e.destination?.latitude === "number" && typeof e.destination?.longitude === "number");
  if (echoed) {
    return dests.map((d) => {
      let best: Eta | null = null;
      let bestD = 1e-3;
      for (const e of etas) {
        const dd = Math.max(Math.abs((e.destination!.latitude as number) - d.lat), Math.abs((e.destination!.longitude as number) - d.lng));
        if (dd <= bestD) {
          best = e;
          bestD = dd;
        }
      }
      return best;
    });
  }
  return etas.length === dests.length ? etas.map((e) => (e && typeof e === "object" ? e : null)) : dests.map(() => null);
}

type Ctx = { call: AppleCallOptions; failure: (status: string, count: number) => void };

/** One /v1/etas call for one origin and up to 10 destinations; writes miles (or null) per miss. */
async function etaBatch(c: Ctx, origin: string, batch: Miss[], settle: (m: Miss, miles: number | null, cacheIt: boolean) => void): Promise<void> {
  const fail = (status: string, cacheIt = true) => {
    c.failure(status, batch.length);
    for (const m of batch) settle(m, null, cacheIt);
  };
  const r = await appleCall("/v1/etas", { origin, destinations: batch.map((m) => m.dest).join("|"), transportType: "Automobile" }, c.call);
  // Not cached: a 429 has its own back-off, a spent daily budget its own day.
  if (!r.ok) return fail(r.status, r.status !== "429" && r.status !== "daily_budget");
  const body = r.body as { etas?: unknown } | null;
  if (!body || !Array.isArray(body.etas)) return fail("bad_body");
  const from = point(origin);
  const dests = batch.map((m) => point(m.dest));
  const etas = matchEtas(body.etas as Eta[], dests);
  let bad = 0;
  batch.forEach((m, k) => {
    const miles = plausibleMiles(etas[k]?.distanceMeters, from, dests[k]);
    if (miles === null) bad++;
    settle(m, miles, true);
  });
  if (bad) c.failure("bad_value", bad);
}

/**
 * Road miles per pair (automobile), or null where unavailable. Never throws.
 * Pairs are served from the cache first; at most `maxLookups` uncached pairs
 * go to Apple, grouped by rounded origin, 10 destinations per call, 4 calls at
 * a time; whatever is not back within `budgetMs` is null. No call at all when
 * road estimates are off or Apple is not configured.
 */
export async function roadMiles(pairs: readonly RoadPair[], o: RoadMilesOptions = {}): Promise<(number | null)[]> {
  const out: (number | null)[] = pairs.map(() => null);
  try {
    if (pairs.length === 0) return out;
    if (!appleServerEnabled(o.env ?? process.env)) return out;
    const now = o.now ?? Date.now;
    const t0 = now();

    const misses = new Map<string, Miss>();
    pairs.forEach((p, i) => {
      if (!p || !isLatLng(p.from) || !isLatLng(p.to)) return;
      const origin = fixed(p.from, 2);
      const dest = fixed(p.to, 4);
      const key = `${origin}>${dest}`;
      const hit = cacheGet(p.from, dest, t0);
      if (hit !== undefined) {
        out[i] = hit;
        return;
      }
      const m = misses.get(key);
      if (m) m.idx.push(i);
      else misses.set(key, { key, origin, dest, idx: [i] });
    });
    if (misses.size === 0 || appleBackingOff(t0)) return out;

    const byOrigin = new Map<string, Miss[]>();
    for (const m of [...misses.values()].slice(0, Math.max(0, o.maxLookups ?? DEFAULT_MAX_LOOKUPS))) {
      const list = byOrigin.get(m.origin);
      if (list) list.push(m);
      else byOrigin.set(m.origin, [m]);
    }
    const batches: [string, Miss[]][] = [];
    for (const [origin, list] of byOrigin) for (let k = 0; k < list.length; k += MAX_DESTINATIONS) batches.push([origin, list.slice(k, k + MAX_DESTINATIONS)]);

    let done = false;
    let failed = 0;
    let lastStatus = "";
    const budget = new AbortController();
    const c: Ctx = {
      call: { fetch: o.fetch, now, env: o.env, signal: budget.signal, requestTimeoutMs: o.requestTimeoutMs, dailyCalls: o.dailyCalls },
      failure: (status, count) => {
        lastStatus = status;
        failed += count;
      },
    };
    const settle = (m: Miss, miles: number | null, cacheIt: boolean) => {
      if (cacheIt) cacheSet(m.origin, m.dest, miles, now());
      // Apple measured from the rounded origin; each truck gets the answer
      // scaled to its own position, exactly as a later cache hit would.
      if (!done) for (const i of m.idx) out[i] = miles === null ? null : (scaledHit({ origin: point(m.origin), miles }, pairs[i].from, point(m.dest)) ?? miles);
    };
    const queue = [...batches];
    const worker = async () => {
      for (let b = queue.shift(); b && !done; b = queue.shift()) await etaBatch(c, b[0], b[1], settle).catch(() => undefined);
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), Math.max(0, o.budgetMs ?? DEFAULT_BUDGET_MS));
    });
    const result = await Promise.race([Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker)).then(() => "done" as const), timedOut]);
    done = true;
    clearTimeout(timer);
    if (result === "timeout") {
      budget.abort();
      // Pairs still unanswered when the budget ran out.
      const open = batches.flatMap(([, list]) => list).filter((m) => m.idx.every((i) => out[i] === null) && cacheGet(point(m.origin), m.dest, now()) === undefined).length;
      if (open) c.failure("timeout", open);
    }
    if (failed > 0) {
      const t = now();
      if (t - lastWarnAt >= WARN_EVERY_MS) {
        lastWarnAt = t;
        (o.warn ?? console.warn)(`[maps] road miles unavailable for ${failed} pair(s), last status ${lastStatus}; straight-line estimate used`);
      }
    }
    return out;
  } catch {
    return out;
  }
}
