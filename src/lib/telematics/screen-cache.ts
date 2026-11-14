import "server-only";

// Bounds on the provider calls the Settings → Telematics screen makes (fix
// round 1, ruling 1). In-process state of ONE server instance: a second
// instance has its own maps. The hard rule is the database's: the sync's
// claim and the stored retry_after; these maps only keep page views and Test
// from adding calls of their own.
//
// - A provider's vehicle list is held 60 s per room, provider and base URL.
//   Only the four vehicle fields are kept (copied): never the token, a
//   header, a URL or anything else of the request or the response.
// - A 429 met by this screen holds that key until its Retry-After passes.
//   It is not written to the connection row: only the sync owns that state.
// - Test rests 15 s per room; clearRoom (a new token, provider or region) ends the rest.
//
// Keys start with the room id, so one room's entries never serve another
// room, and clearRoom drops a room's lists after its provider, region or
// token changed.
//
// Fix round 2: a per-room generation. clearRoom bumps it; a view captures it
// before it reads the token and calls the provider, and its list is stored
// only while the generation is unchanged, so a view in flight during a token
// paste cannot put the old account's list back. Simultaneous views of one
// key share one call (one in-flight promise per key and generation); a
// failure is shared by its waiters but never stored.

import type { TelematicsProvider, TelematicsVehicle } from "./types";

export const VEHICLE_TTL_MS = 60_000;
export const TEST_COOLDOWN_MS = 15_000;

type Held = { vehicles: TelematicsVehicle[]; at: number };

const lists = new Map<string, Held>();
const waits = new Map<string, number>();
const tests = new Map<string, number>();
const generations = new Map<string, number>();
const inflight = new Map<string, { gen: number; promise: Promise<TelematicsVehicle[]> }>();

function roomOf(key: string): string {
  return key.slice(0, key.indexOf("|"));
}

/** The room's generation: bumped by every clearRoom. */
export function roomGeneration(organizationId: string): number {
  return generations.get(organizationId) ?? 0;
}

/** The cache key of a room's connection: room, provider and base URL. */
export function cacheKey(organizationId: string, provider: TelematicsProvider, baseUrl: string | null | undefined): string {
  return `${organizationId}|${provider}|${baseUrl ?? ""}`;
}

/** The held list of `key`: fresh within 60 s, else stale (still shown while the provider asks us to wait). */
export function heldVehicles(key: string, nowMs: number): { vehicles: TelematicsVehicle[]; fresh: boolean; at: number } | null {
  const h = lists.get(key);
  if (!h) return null;
  return { vehicles: h.vehicles.map((v) => ({ ...v })), fresh: nowMs - h.at < VEHICLE_TTL_MS, at: h.at };
}

/**
 * Holds a successful vehicle list (failed calls are never held), only if the
 * room's generation is still `gen`, the one captured before the call.
 */
export function putVehicles(key: string, vehicles: readonly TelematicsVehicle[], nowMs: number, gen: number): void {
  if (gen !== roomGeneration(roomOf(key))) return;
  lists.set(key, { vehicles: vehicles.map((v) => ({ externalId: v.externalId, name: v.name, vin: v.vin, plate: v.plate })), at: nowMs });
}

/** Until when this screen must not call the provider for `key` (a 429 it met), or null. */
export function screenWaitUntil(key: string, nowMs: number): number | null {
  const until = waits.get(key);
  if (until === undefined) return null;
  if (until <= nowMs) {
    waits.delete(key);
    return null;
  }
  return until;
}

/** Records a 429's wait for `key`. */
export function holdScreen(key: string, untilMs: number): void {
  waits.set(key, Math.max(untilMs, waits.get(key) ?? 0));
}

/** Milliseconds until room `organizationId` may test again; 0 when it may. */
export function testCooldownLeft(organizationId: string, nowMs: number): number {
  const at = tests.get(organizationId);
  return at === undefined ? 0 : Math.max(0, at + TEST_COOLDOWN_MS - nowMs);
}

/** Records that room `organizationId` called the provider for a test. */
export function markTest(organizationId: string, nowMs: number): void {
  tests.set(organizationId, nowMs);
}

/**
 * The vehicle list of `key` from one shared call: a view joins a call in
 * flight for the same key and generation, else starts `load`. The list is
 * stored under the generation rule; a failure reaches every waiter and is not
 * stored. `now` is read when the call ends (the moment the list was had).
 */
export function sharedVehicles(key: string, gen: number, load: () => Promise<TelematicsVehicle[]>, now: () => number): Promise<TelematicsVehicle[]> {
  const cur = inflight.get(key);
  if (cur && cur.gen === gen && gen === roomGeneration(roomOf(key))) return cur.promise;
  const promise = load().then((vehicles) => {
    putVehicles(key, vehicles, now(), gen);
    return vehicles;
  });
  const entry = { gen, promise };
  inflight.set(key, entry);
  const done = () => {
    if (inflight.get(key) === entry) inflight.delete(key);
  };
  promise.then(done, done);
  return promise;
}

/**
 * Drops the room's held lists, calls in flight and Test mark, and bumps its
 * generation (its provider, region or token changed). Waits stay: they are the provider's.
 */
export function clearRoom(organizationId: string): void {
  const prefix = `${organizationId}|`;
  for (const k of [...lists.keys()]) if (k.startsWith(prefix)) lists.delete(k);
  for (const k of [...inflight.keys()]) if (k.startsWith(prefix)) inflight.delete(k);
  // A Test that met the old token (no_token, auth) must not make the fixed one wait (polish A, item 3).
  tests.delete(organizationId);
  generations.set(organizationId, roomGeneration(organizationId) + 1);
}

/** Tests only. */
export function resetScreenCache(): void {
  lists.clear();
  waits.clear();
  tests.clear();
  generations.clear();
  inflight.clear();
}

/** Tests only: everything held, to prove what is (not) stored. */
export function screenCacheSnapshot(): unknown {
  return { lists: [...lists.entries()], waits: [...waits.entries()], tests: [...tests.entries()], generations: [...generations.entries()], inflight: [...inflight.keys()] };
}
