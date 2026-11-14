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
import { createDriver } from "./driver";
import { errorCodeOf } from "./errors";
import { matchTrucks, type MatchSummary, type MatchTruck } from "./match";
import { hasRoomToken, readRoomToken } from "./secrets";
import type { SyncGate } from "./settings";
import type { CapabilityReport, TelematicsConfig, TelematicsDriver, TelematicsErrorCode, TelematicsProvider } from "./types";
import { loadSimWorld } from "./world";

/** The deadline of one live provider call from the settings screen. */
export const SETTINGS_PROVIDER_DEADLINE_MS = 10_000;

const CONNECTION_COLUMNS =
  "id, organization_id, provider, config, is_enabled, last_sync_at, last_attempt_at, last_error, last_error_code, capabilities, created_at, updated_at";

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

type DriverFor = { provider: TelematicsProvider; driver: TelematicsDriver } | { provider: TelematicsProvider | null; error: TelematicsErrorCode | "not_configured" };

/** A driver for the room's saved connection: Samsara with its token, or the simulator over the room's own fleet. */
async function roomDriver(organizationId: string, opts: { fetch?: typeof fetch }): Promise<DriverFor> {
  const admin = createAdminClient();
  const { data: conn, error } = await admin
    .from("telematics_connections")
    .select("provider, config")
    .eq("organization_id", organizationId)
    .maybeSingle<{ provider: TelematicsProvider; config: TelematicsConfig | null }>();
  if (error) return { provider: null, error: "internal" };
  if (!conn) return { provider: null, error: "not_configured" };
  try {
    let token: string | null = null;
    if (conn.provider === "samsara") {
      token = await readRoomToken(organizationId);
      if (token === null) return { provider: conn.provider, error: "no_token" };
    }
    const world = conn.provider === "simulator" ? await loadSimWorld(admin, organizationId) : undefined;
    const driver = createDriver({ provider: conn.provider, config: conn.config ?? {} }, { token, fetch: opts.fetch, world });
    token = null;
    return { provider: conn.provider, driver };
  } catch (e) {
    return { provider: conn.provider, error: errorCodeOf(e) };
  }
}

/** "Test connection": the saved connection's capability report, or a code. */
export async function probeRoomConnection(
  organizationId: string,
  opts: { fetch?: typeof fetch } = {},
): Promise<{ provider: TelematicsProvider; report: CapabilityReport } | { provider: TelematicsProvider | null; error: TelematicsErrorCode | "not_configured" }> {
  const d = await roomDriver(organizationId, opts);
  if ("error" in d) return d;
  try {
    const report = await d.driver.checkCapabilities({ deadline: deadlineIn(SETTINGS_PROVIDER_DEADLINE_MS) });
    return { provider: d.provider, report: { vehicles: report.vehicles, gps: report.gps, hos: report.hos } };
  } catch (e) {
    return { provider: d.provider, error: errorCodeOf(e) };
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
};

/**
 * How the provider's vehicles match the room's non-archived trucks, from a
 * live vehicle list (10-second deadline). A simulator vehicle is
 * "sim-<truck id>", matched by that id as the sync does.
 */
export async function getMatchSummary(
  organizationId: string,
  opts: { fetch?: typeof fetch } = {},
): Promise<MatchData | { error: TelematicsErrorCode | "not_configured" }> {
  const d = await roomDriver(organizationId, opts);
  if ("error" in d) return { error: d.error };
  try {
    const vehicles = await d.driver.listVehicles({ deadline: deadlineIn(SETTINGS_PROVIDER_DEADLINE_MS) });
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
    const simulator = d.provider === "simulator";
    const matchable = simulator ? trucks.map((t) => ({ ...t, external_vehicle_id: `sim-${t.id}` })) : trucks;
    const summary = matchTrucks(matchable, vehicles);
    return {
      ...summary,
      provider: d.provider,
      trucks,
      vehicleNames: Object.fromEntries(vehicles.map((v) => [v.externalId, v.name])),
      positionsAt: Object.fromEntries(positions.map((p) => [p.truck_id, p.located_at])),
    };
  } catch (e) {
    return { error: errorCodeOf(e) };
  }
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
