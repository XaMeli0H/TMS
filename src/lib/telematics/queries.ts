import "server-only";

// Reads of the Settings → Telematics screen and its actions.
//
// The connection row (the columns clients may select) is read with the user's
// client: an admin: view member may see it, and RLS stays the second layer.
// Everything else needs the service client: the token and the sync gate are
// service-only, and an admin: view member has no trucks or dispatch rights,
// yet the match table shows trucks and their last positions. Callers guard
// first (the page: requireModule("admin"); the actions: assertModule("admin",
// "edit")) and pass the session's room; every read here names that room.
//
// The token is read only to build a driver in this process (readRoomToken
// through secret-store) and never leaves these functions: results carry
// codes, counts, names and ids only.

import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { TelematicsConnection } from "@/types/database";
import { deadlineIn } from "./budget";
import { createDriver, type DriverContext } from "./driver";
import { errorCodeOf, TelematicsError } from "./errors";
import { planFleetImport, type FleetImportPlan } from "./fleet-import";
import { matchTrucks, type MatchSummary, type MatchTruck } from "./match";
import { matchTrailers, type UnlinkedTrailer } from "./trailer-match";
import { hasRoomToken, readRoomToken } from "./secrets";
import type { SyncGate } from "./settings";
import { cacheKey, heldVehicles, holdScreen, markTest, roomGeneration, screenWaitUntil, sharedVehicles, testCooldownLeft } from "./screen-cache";
import { DEFAULT_RETRY_AFTER_SEC } from "./sync-core";
import type { CapabilityReport, TelematicsConfig, TelematicsDriver, TelematicsErrorCode, TelematicsProvider, TelematicsTrailer, TelematicsVehicle } from "./types";
import { loadSimWorld } from "./world";

/** The deadline of one live provider call from the settings screen. */
export const SETTINGS_PROVIDER_DEADLINE_MS = 10_000;

const CONNECTION_COLUMNS =
  "id, organization_id, provider, config, is_enabled, last_sync_at, last_attempt_at, last_error, last_error_code, capabilities, auto_import, auto_import_checked_at, auto_import_added, auto_import_error_code, video_library_url, created_at, updated_at";

/**
 * The room's connection and whether a token is saved. `hasToken` is null when
 * that could not be checked (the page then says so, and never guesses).
 * Throws Error("telematics_settings_unavailable") when the row cannot be read.
 */
export async function getTelematicsSettings(organizationId: string): Promise<{ connection: TelematicsConnection | null; hasToken: boolean | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("telematics_connections").select(CONNECTION_COLUMNS).eq("organization_id", organizationId).maybeSingle<TelematicsConnection>();
  if (error) throw new Error("telematics_settings_unavailable");
  let hasToken: boolean | null;
  try {
    hasToken = await hasRoomToken(organizationId);
  } catch {
    hasToken = null;
  }
  return { connection: data ?? null, hasToken };
}

/** The room's saved connection, with the stored provider wait (service-only columns). */
type Conn = { provider: TelematicsProvider; config: TelematicsConfig | null; last_error_code: TelematicsErrorCode | null; retry_after: string | null };

type Opts = { fetch?: typeof fetch; now?: () => Date };

/** Why this screen must not call the provider now, as an instant (ISO), or null. */
function waitOf(conn: Conn, key: string, nowMs: number): string | null {
  // The sync's stored 429 wait (the database's hard rule) …
  if (conn.last_error_code === "rate_limited" && conn.retry_after && Date.parse(conn.retry_after) > nowMs) return conn.retry_after;
  // … or a 429 this screen met itself (held in this process).
  const held = screenWaitUntil(key, nowMs);
  return held === null ? null : new Date(held).toISOString();
}

/**
 * A 429 met by this screen: held in this process only, never written to the
 * row (the sync owns that state). Timed from `metMs`, the moment it was met
 * (read after the call failed), not from the request's start.
 */
function holdAfter429(e: unknown, key: string, metMs: number): string | null {
  if (!(e instanceof TelematicsError) || e.kind !== "rate_limited") return null;
  const said = e.retryAfterSec !== null && e.retryAfterSec > 0 ? e.retryAfterSec : DEFAULT_RETRY_AFTER_SEC;
  const until = metMs + said * 1000;
  holdScreen(key, until);
  return new Date(until).toISOString();
}

async function readConn(organizationId: string): Promise<{ conn: Conn | null } | { error: "internal" }> {
  const { data, error } = await createAdminClient()
    .from("telematics_connections")
    .select("provider, config, last_error_code, retry_after")
    .eq("organization_id", organizationId)
    .maybeSingle<Conn>();
  return error ? { error: "internal" } : { conn: data ?? null };
}

/** The room has no saved token: answered as "no_token" (thrown inside a shared call). */
class NoToken extends Error {
  constructor() {
    super("no_token");
    this.name = "NoToken";
  }
}

/**
 * A driver for the room's saved connection: Samsara with its token, or the
 * simulator over the room's own fleet. Throws driver errors. The screen never
 * waits out a 429 inside a request (`retryRateLimit: false`, declared on
 * DriverContext; the sync leaves it out).
 */
async function roomDriver(organizationId: string, conn: Conn, opts: Opts): Promise<TelematicsDriver | { error: "no_token" }> {
  let token: string | null = null;
  if (conn.provider === "samsara") {
    token = await readRoomToken(organizationId);
    if (token === null) return { error: "no_token" };
  }
  const world = conn.provider === "simulator" ? await loadSimWorld(createAdminClient(), organizationId) : undefined;
  const ctx: DriverContext = { token, fetch: opts.fetch, now: opts.now, world, retryRateLimit: false };
  const driver = createDriver({ provider: conn.provider, config: conn.config ?? {} }, ctx);
  token = null;
  return driver;
}

export type ProbeResult =
  | { provider: TelematicsProvider; report: CapabilityReport; probed: { provider: TelematicsProvider; baseUrl: string | null } }
  | { provider: TelematicsProvider | null; error: TelematicsErrorCode | "not_configured" | "wait" | "test_cooldown"; waitUntil?: string };

/**
 * "Test connection": the saved connection's capability report, or a code.
 * No provider call while the provider asks us to wait ("wait", with the
 * instant), nor within 15 s of this room's last test ("test_cooldown").
 */
export async function probeRoomConnection(organizationId: string, opts: Opts = {}): Promise<ProbeResult> {
  const clock = opts.now ?? (() => new Date());
  const nowMs = clock().getTime();
  const r = await readConn(organizationId);
  if ("error" in r) return { provider: null, error: "internal" };
  const conn = r.conn;
  if (!conn) return { provider: null, error: "not_configured" };
  const baseUrl = conn.config?.baseUrl ?? null;
  const key = cacheKey(organizationId, conn.provider, baseUrl);
  const waitUntil = waitOf(conn, key, nowMs);
  if (waitUntil) return { provider: conn.provider, error: "wait", waitUntil };
  if (testCooldownLeft(organizationId, nowMs) > 0) return { provider: conn.provider, error: "test_cooldown" };
  // Marked before the first await: a second Test of the room started meanwhile gets the cooldown.
  markTest(organizationId, nowMs);
  try {
    const driver = await roomDriver(organizationId, conn, opts);
    if ("error" in driver) return { provider: conn.provider, error: driver.error };
    const report = await driver.checkCapabilities({ deadline: deadlineIn(SETTINGS_PROVIDER_DEADLINE_MS) });
    return { provider: conn.provider, report: { vehicles: report.vehicles, gps: report.gps, hos: report.hos }, probed: { provider: conn.provider, baseUrl } };
  } catch (e) {
    const held = holdAfter429(e, key, clock().getTime());
    if (held) return { provider: conn.provider, error: "wait", waitUntil: held };
    return { provider: conn.provider, error: errorCodeOf(e) };
  }
}

export type MatchTableTruck = MatchTruck & { updated_at: string };

export type MatchData = MatchSummary & {
  provider: TelematicsProvider;
  trucks: MatchTableTruck[];
  /** Vehicle id → the provider's name for it. */
  vehicleNames: Record<string, string>;
  /** Truck id → time of its last stored fix. */
  positionsAt: Record<string, string>;
  /** Set when the provider asks us to wait: the list shown is the one held from before. */
  waitUntil?: string;
  /** The unmatched vehicles that "Add trucks" would create, and those it leaves out (none for the simulator). */
  importPlan: FleetImportPlan;
};

export type MatchError = { error: TelematicsErrorCode | "not_configured" } | { error: "wait"; waitUntil: string };

/**
 * How the provider's vehicles match the room's non-archived trucks. The
 * vehicle list comes from the screen cache (60 s per room, provider and base
 * URL) or a live call (10-second deadline); the match is recomputed from the
 * room's current trucks on every view. While the provider asks us to wait, no
 * call is made: a held list is shown with `waitUntil`, else the wait itself.
 * A simulator vehicle is "sim-<truck id>", matched by that id as the sync
 * does; the simulator makes no outside call and is not cached.
 */
export async function getMatchSummary(organizationId: string, opts: Opts = {}): Promise<MatchData | MatchError> {
  const clock = opts.now ?? (() => new Date());
  const nowMs = clock().getTime();
  // Captured before the token is read: a clear (token paste) after this point keeps this view's list out of the cache.
  const gen = roomGeneration(organizationId);
  const r = await readConn(organizationId);
  if ("error" in r) return { error: "internal" };
  const conn = r.conn;
  if (!conn) return { error: "not_configured" };
  const simulator = conn.provider === "simulator";
  const key = cacheKey(organizationId, conn.provider, conn.config?.baseUrl ?? null);
  try {
    let vehicles: TelematicsVehicle[];
    let waitUntil: string | undefined;
    const held = simulator ? null : heldVehicles(key, nowMs);
    const wait = simulator ? null : waitOf(conn, key, nowMs);
    if (wait) {
      if (!held) return { error: "wait", waitUntil: wait };
      vehicles = held.vehicles;
      waitUntil = wait;
    } else if (held?.fresh) {
      vehicles = held.vehicles;
    } else {
      const load = async () => {
        const driver = await roomDriver(organizationId, conn, opts);
        if ("error" in driver) throw new NoToken();
        return driver.listVehicles({ deadline: deadlineIn(SETTINGS_PROVIDER_DEADLINE_MS) });
      };
      try {
        // Simultaneous views of one key share one call; the list is stored only under the generation rule.
        vehicles = simulator ? await load() : await sharedVehicles(key, gen, load, () => clock().getTime());
      } catch (e) {
        if (e instanceof NoToken) return { error: "no_token" };
        const until = holdAfter429(e, key, clock().getTime());
        if (until) return { error: "wait", waitUntil: until };
        throw e;
      }
    }

    const admin = createAdminClient();
    const trucks = await readAll<MatchTableTruck>((from, to) =>
      admin
        .from("trucks")
        .select("id, unit_number, vin, external_vehicle_id, updated_at")
        .eq("organization_id", organizationId)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    );
    const positions = await readAll<{ truck_id: string; located_at: string }>((from, to) =>
      admin.from("truck_positions").select("truck_id, located_at").eq("organization_id", organizationId).order("truck_id").range(from, to),
    );
    const matchable = simulator ? trucks.map((t) => ({ ...t, external_vehicle_id: `sim-${t.id}` })) : trucks;
    const summary = matchTrucks(matchable, vehicles);
    return {
      ...summary,
      provider: conn.provider,
      trucks,
      vehicleNames: Object.fromEntries(vehicles.map((v) => [v.externalId, v.name])),
      positionsAt: Object.fromEntries(positions.map((p) => [p.truck_id, p.located_at])),
      importPlan: simulator ? { create: [], skipped: [], vehicles: summary.matched.length + summary.ambiguous.length + summary.unknownVehicles.length, matched: summary.matched.length } : planFleetImport(vehicles, trucks),
      ...(waitUntil ? { waitUntil } : {}),
    };
  } catch (e) {
    return { error: errorCodeOf(e) };
  }
}

export type TrailerMatchData = {
  /** The provider whose trailer list this is: the section's count line names it. */
  provider: TelematicsProvider;
  total: number;
  linked: number;
  unlinked: UnlinkedTrailer[];
  /** Trailer id → unit number, for the units the reasons name. */
  units: Record<string, string>;
};

/** The room's Samsara trailer lists held for a minute, like the vehicle lists: key (room, provider, base URL) plus the room's generation. */
const trailerLists = new Map<string, { gen: number; at: number; list: TelematicsTrailer[] }>();
const TRAILER_TTL_MS = 60_000;

/**
 * How the provider's trailers link to the room's non-archived trailers (the
 * rule of the sync: trailer-match.ts, or "sim-<id>" for the simulator). The
 * provider's list is read live (10-second deadline) and held 60 s per room,
 * provider and base URL; it waits out a 429 like the vehicle read, and a list
 * that stopped early is an error ("unavailable"), never a partial list. A
 * driver without trailers gives an empty summary.
 */
export async function getTrailerMatchSummary(organizationId: string, opts: Opts = {}): Promise<TrailerMatchData | MatchError> {
  const clock = opts.now ?? (() => new Date());
  const nowMs = clock().getTime();
  const gen = roomGeneration(organizationId);
  const r = await readConn(organizationId);
  if ("error" in r) return { error: "internal" };
  const conn = r.conn;
  if (!conn) return { error: "not_configured" };
  const simulator = conn.provider === "simulator";
  const key = cacheKey(organizationId, conn.provider, conn.config?.baseUrl ?? null);
  try {
    const held = simulator ? undefined : trailerLists.get(key);
    let list: TelematicsTrailer[];
    if (held && held.gen === gen && nowMs - held.at < TRAILER_TTL_MS) {
      list = held.list.map((t) => ({ ...t }));
    } else {
      const wait = simulator ? null : waitOf(conn, key, nowMs);
      if (wait) return { error: "wait", waitUntil: wait };
      try {
        const driver = await roomDriver(organizationId, conn, opts);
        if ("error" in driver) return { error: "no_token" };
        if (!driver.listTrailers) return { provider: conn.provider, total: 0, linked: 0, unlinked: [], units: {} };
        list = await driver.listTrailers({ deadline: deadlineIn(SETTINGS_PROVIDER_DEADLINE_MS) });
      } catch (e) {
        const until = holdAfter429(e, key, clock().getTime());
        if (until) return { error: "wait", waitUntil: until };
        throw e;
      }
      if (!simulator && gen === roomGeneration(organizationId)) trailerLists.set(key, { gen, at: clock().getTime(), list: list.map((t) => ({ externalId: t.externalId, name: t.name })) });
    }
    const trailers = await readAll<{ id: string; unit_number: string }>((from, to) =>
      createAdminClient().from("trailers").select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).order("id").range(from, to),
    );
    const units = Object.fromEntries(trailers.map((t) => [t.id, t.unit_number]));
    if (simulator) {
      // A simulator trailer is "sim-<trailer id>": it links to that trailer, whatever the unit number.
      const linked = list.filter((t) => t.externalId.startsWith("sim-") && trailers.some((x) => x.id === t.externalId.slice(4)));
      const rest = list.filter((t) => !linked.includes(t));
      return { provider: conn.provider, total: list.length, linked: linked.length, unlinked: rest.map((t) => ({ externalId: t.externalId, name: t.name, reason: "no_trailer" as const, trailerIds: [] })), units };
    }
    const { matched, unlinked } = matchTrailers(trailers, list);
    return { provider: conn.provider, total: list.length, linked: matched.length, unlinked, units };
  } catch (e) {
    return { error: errorCodeOf(e) };
  }
}

/** Tests only. */
export function resetTrailerLists(): void {
  trailerLists.clear();
}

/** The claim gate of the room's connection (service-only columns), to word a refused "Sync now". Throws when unreadable. */
export async function readSyncGate(organizationId: string): Promise<SyncGate | null> {
  const { data, error } = await createAdminClient()
    .from("telematics_connections")
    .select("is_enabled, last_error_code, retry_after, sync_started_at")
    .eq("organization_id", organizationId)
    .maybeSingle<SyncGate>();
  if (error) throw new Error("telematics_gate_unavailable");
  return data ?? null;
}
