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
// - Test rests 15 s per room.
//
// Keys start with the room id, so one room's entries never serve another
// room, and clearRoom drops a room's lists after its provider, region or
// token changed.

import type { TelematicsProvider, TelematicsVehicle } from "./types";

export const VEHICLE_TTL_MS = 60_000;
export const TEST_COOLDOWN_MS = 15_000;

type Held = { vehicles: TelematicsVehicle[]; at: number };

const lists = new Map<string, Held>();
const waits = new Map<string, number>();
const tests = new Map<string, number>();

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

/** Holds a successful vehicle list (failed calls are never held). */
export function putVehicles(key: string, vehicles: readonly TelematicsVehicle[], nowMs: number): void {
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

/** Drops the room's held lists (its provider, region or token changed). Waits stay: they are the provider's. */
export function clearRoom(organizationId: string): void {
  const prefix = `${organizationId}|`;
  for (const k of [...lists.keys()]) if (k.startsWith(prefix)) lists.delete(k);
}

/** Tests only. */
export function resetScreenCache(): void {
  lists.clear();
  waits.clear();
  tests.clear();
}

/** Tests only: everything held, to prove what is (not) stored. */
export function screenCacheSnapshot(): unknown {
  return { lists: [...lists.entries()], waits: [...waits.entries()], tests: [...tests.entries()] };
}
