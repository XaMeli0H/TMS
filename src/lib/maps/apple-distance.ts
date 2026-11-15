// Road miles from Apple's Maps Server API (automobile routing; truck routing
// is out of scope). Server only. What leaves the server: the truck's position
// rounded to 2 decimals (about 1 km) and the stop's coordinates rounded to 4
// decimals; no names, no ids. Nothing here ever throws to the caller: any
// failure (not configured, HTTP error, timeout, odd body, implausible value)
// is a null for that pair, and the ETA falls back to the straight line.
// The cache, the per-call cap, the 429 back-off and the daily call budget are
// in this process's memory (each server instance has its own).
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
import { appleKeyConfig, signServerToken, type AppleKeyConfig } from "./apple-token";

/** Closed allow-list: no request carrying an Apple token goes anywhere else. */
export const APPLE_MAPS_HOSTS = ["maps-api.apple.com"] as const;
const BASE = "https://maps-api.apple.com";

/** Apple's documented limit of destinations per /v1/etas call. */
export const MAX_DESTINATIONS = 10;
export const DEFAULT_BUDGET_MS = 2500;
export const DEFAULT_REQUEST_TIMEOUT_MS = 2000;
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
export const DEFAULT_BACKOFF_MS = 5 * 60_000;
/**
 * Calls to Apple (token and etas) this process makes per UTC day at most;
 * past it every uncached pair is null until the next UTC day. A safety net
 * under the team's 25,000 daily service calls, which MapKit JS shares.
 */
export const DEFAULT_DAILY_CALLS = 20_000;
const DAY_MS = 86_400_000;
/** An access token is renewed this long before Apple says it expires. */
const TOKEN_MARGIN_MS = 60_000;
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

type Env = Partial<Record<string, string | undefined>>;

/** `TMS_ROAD_ETA`: "apple" (default, blank or unset) or "off"; any other value is "off" (nothing leaves the server). */
export function roadEtaMode(env: Env = process.env): "apple" | "off" {
  const v = env.TMS_ROAD_ETA?.trim().toLowerCase();
  return !v || v === "apple" ? "apple" : "off";
}

/** The signing key when road estimates are on and Apple is configured, else null. */
export function roadEtaConfig(env: Env = process.env): AppleKeyConfig | null {
  return roadEtaMode(env) === "apple" ? appleKeyConfig(env) : null;
}

export function roadEtaEnabled(env: Env = process.env): boolean {
  return roadEtaConfig(env) !== null;
}

/** True only for an https URL on an allowed host, without user, password or port. */
export function isAppleUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && (APPLE_MAPS_HOSTS as readonly string[]).includes(u.hostname);
  } catch {
    return false;
  }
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
let access: { token: string; expiresAt: number } | null = null;
let accessInFlight: Promise<{ token: string } | { status: string }> | null = null;
let backoffUntil = 0;
let lastWarnAt = Number.NEGATIVE_INFINITY;
let spent = { day: -1, calls: 0 };

/** Forget the cache, the access token, the back-off and the warning clock (tests). */
export function resetRoadMilesState(): void {
  cache.clear();
  cacheCount = 0;
  access = null;
  accessInFlight = null;
  backoffUntil = 0;
  lastWarnAt = Number.NEGATIVE_INFINITY;
  spent = { day: -1, calls: 0 };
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

function retryAfterMs(h: string | null, t: number): number {
  if (!h) return DEFAULT_BACKOFF_MS;
  const s = Number(h.trim());
  if (Number.isFinite(s) && s >= 0) return s * 1000;
  const at = Date.parse(h);
  return Number.isNaN(at) ? DEFAULT_BACKOFF_MS : Math.max(0, at - t);
}

type Ctx = {
  config: AppleKeyConfig;
  fetch: typeof fetch;
  now: () => number;
  signal: AbortSignal;
  requestTimeoutMs: number;
  dailyCalls: number;
  failure: (status: string, count: number) => void;
};

/** A GET to Apple: allowed host only, no redirects, its own timeout inside the call's budget. */
async function appleGet(c: Ctx, path: string, query: Record<string, string> | null, bearer: string): Promise<Response> {
  const day = Math.floor(c.now() / DAY_MS);
  if (spent.day !== day) spent = { day, calls: 0 };
  if (spent.calls >= c.dailyCalls) throw new DailyBudgetSpent();
  spent.calls++;
  const url = `${BASE}${path}${query ? `?${new URLSearchParams(query).toString()}` : ""}`;
  if (!isAppleUrl(url)) throw new Error("host not allowed");
  return c.fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${bearer}` },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([c.signal, AbortSignal.timeout(c.requestTimeoutMs)]),
  });
}

class DailyBudgetSpent extends Error {}

const reason = (e: unknown) =>
  e instanceof DailyBudgetSpent ? "daily_budget" : e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "network";

function back429(res: Response, t: number): void {
  backoffUntil = Math.max(backoffUntil, t + retryAfterMs(res.headers.get("retry-after"), t));
}

type TokenResult = { token: string } | { status: string };

/** A cached access token, or a new one from /v1/token; a failure status when Apple refuses or fails. */
async function accessToken(c: Ctx): Promise<TokenResult> {
  if (access && c.now() < access.expiresAt - TOKEN_MARGIN_MS) return { token: access.token };
  if (!accessInFlight) {
    accessInFlight = (async (): Promise<TokenResult> => {
      try {
        const res = await appleGet(c, "/v1/token", null, signServerToken(c.config, Math.floor(c.now() / 1000)));
        if (res.status === 429) back429(res, c.now());
        if (res.status !== 200) return { status: String(res.status) };
        const body = (await res.json().catch(() => null)) as { accessToken?: unknown; expiresInSeconds?: unknown } | null;
        const token = body?.accessToken;
        const ttl = body?.expiresInSeconds;
        if (typeof token !== "string" || !token || typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0) return { status: "bad_body" };
        access = { token, expiresAt: c.now() + ttl * 1000 };
        return { token };
      } catch (e) {
        return { status: reason(e) };
      } finally {
        accessInFlight = null;
      }
    })();
  }
  return accessInFlight;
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

/** One /v1/etas call for one origin and up to 10 destinations; writes miles (or null) per miss. */
async function etaBatch(c: Ctx, origin: string, batch: Miss[], settle: (m: Miss, miles: number | null, cacheIt: boolean) => void): Promise<void> {
  const fail = (status: string, cacheIt = true) => {
    c.failure(status, batch.length);
    for (const m of batch) settle(m, null, cacheIt);
  };
  if (c.now() < backoffUntil) return fail("429", false);
  const got = await accessToken(c);
  // Not cached: a 429 has its own back-off, a spent daily budget its own day.
  if ("status" in got) return fail(got.status, got.status !== "429" && got.status !== "daily_budget");
  const token = got.token;
  let res: Response;
  try {
    res = await appleGet(c, "/v1/etas", { origin, destinations: batch.map((m) => m.dest).join("|"), transportType: "Automobile" }, token);
  } catch (e) {
    const why = reason(e);
    return fail(why, why !== "daily_budget");
  }
  if (res.status === 429) {
    back429(res, c.now());
    return fail("429", false);
  }
  if (res.status === 401) access = null;
  if (res.status !== 200) return fail(String(res.status));
  const body = (await res.json().catch(() => null)) as { etas?: unknown } | null;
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
    const config = roadEtaConfig(o.env ?? process.env);
    if (!config) return out;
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
    if (misses.size === 0 || t0 < backoffUntil) return out;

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
      config,
      fetch: o.fetch ?? globalThis.fetch,
      now,
      signal: budget.signal,
      requestTimeoutMs: o.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      dailyCalls: o.dailyCalls ?? DEFAULT_DAILY_CALLS,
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
