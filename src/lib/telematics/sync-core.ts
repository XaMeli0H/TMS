// One room's telematics sync, and the sweep over every enabled room.
//
// This is the one place that works across rooms, with the service client
// (row-level security does not apply). The room list comes only from
// telematics_enabled_rooms(); every other read names the room in the same
// chain (`.eq("organization_id", organizationId)`) and every function call
// passes it as p_org. Writes go only through four service-only functions:
// claim_telematics_sync, upsert_truck_positions, upsert_driver_hos and
// finish_telematics_sync. Telematics never touches loads (spec 10а.3).
//
// The provider token is read only for a Samsara room, only through
// secret-store, and handed to the driver in memory. What is stored or returned
// about a failure is a code and our own sentence for it, never provider text
// or an error's message.
//
// No `server-only`: the seed imports this with its own service client.

import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "@/lib/supabase/paged";
import { deadlineIn, ROOM_HEADROOM_MS, SYNC_BUDGET_MS, type Deadline } from "./budget";
import { createDriver } from "./driver";
import { errorCodeOf, TelematicsError } from "./errors";
import { matchTrucks, type MatchTruck } from "./match";
import { getRoomSecret, TOKEN_SECRET } from "./secret-store";
import { clockRows, positionRows, rotateRooms, syncErrorText, type ClockRejects, type PositionRejects } from "./sync-plan";
import type {
  CapabilityReport,
  CapabilityState,
  TelematicsConfig,
  TelematicsErrorCode,
  TelematicsHosClock,
  TelematicsProvider,
} from "./types";
import { loadSimWorld } from "./world";

/** Without a Retry-After from the provider, wait this long after a 429. */
export const DEFAULT_RETRY_AFTER_SEC = 60;
/** Rows per upsert call (the functions take at most 5000). */
const UPSERT_CHUNK = 1000;

export interface RoomSyncResult {
  organizationId: string;
  ok: boolean;
  skipped?: "not_claimed" | "budget";
  /** Rows the database wrote (a fix older than the stored one counts 0). */
  positions: number;
  clocks: number;
  code?: TelematicsErrorCode;
  /** Provider positions dropped before writing (see sync-plan.ts). */
  rejected?: PositionRejects;
  /** Provider clocks dropped before writing. */
  rejectedClocks?: ClockRejects;
}

export interface SyncOptions {
  now?: () => Date;
  deadline?: Deadline;
  fetch?: typeof fetch;
}

type ConnectionRow = { provider: TelematicsProvider; config: TelematicsConfig | null; feed_cursor: string | null };

/** A failure of our own database calls: reported as "internal", never with its text. */
class SyncStepError extends Error {
  constructor(step: string) {
    super(step);
    this.name = "SyncStepError";
  }
}

async function rpcCount(admin: SupabaseClient, fn: "upsert_truck_positions" | "upsert_driver_hos", org: string, rows: readonly object[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { data, error } = await admin.rpc(fn, { p_org: org, p_rows: rows.slice(i, i + UPSERT_CHUNK) });
    if (error) throw new SyncStepError(fn);
    written += typeof data === "number" ? data : 0;
  }
  return written;
}

/** Releases the claim; true when the database took it. Never throws. */
async function finish(
  admin: SupabaseClient,
  org: string,
  f: { ok: boolean; code?: TelematicsErrorCode; cursor?: string | null; retryAfterSec?: number | null; capabilities?: CapabilityReport | null },
): Promise<boolean> {
  try {
    const { error } = await admin.rpc("finish_telematics_sync", {
      p_org: org,
      p_ok: f.ok,
      p_code: f.ok ? null : (f.code ?? "internal"),
      p_error: f.ok ? null : syncErrorText(f.code ?? "internal"),
      p_cursor: f.ok ? (f.cursor ?? null) : null,
      p_retry_after_sec: f.retryAfterSec ?? null,
      p_capabilities: f.capabilities ?? null,
    });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Syncs room `organizationId` once: claim → connection and token → driver →
 * vehicles → match → positions → write → clocks → write → finish. Never
 * throws; whatever fails after the claim, the claim is released by finish.
 */
export async function runRoomSync(
  admin: SupabaseClient,
  organizationId: string,
  opts: SyncOptions & { manual?: boolean } = {},
): Promise<RoomSyncResult> {
  const org = organizationId;
  const now = opts.now ?? (() => new Date());
  const deadline = opts.deadline ?? deadlineIn(SYNC_BUDGET_MS);
  const result: RoomSyncResult = { organizationId: org, ok: false, positions: 0, clocks: 0 };

  // 1. Claim. If the call itself fails we cannot know whether the claim is ours,
  //    so it is not released here; an unreleased claim expires after 2 minutes.
  try {
    const { data, error } = await admin.rpc("claim_telematics_sync", { p_org: org, p_manual: opts.manual === true });
    if (error) return { ...result, code: "internal" };
    if (data !== true) return { ...result, skipped: "not_claimed" };
  } catch {
    return { ...result, code: "internal" };
  }

  let code: TelematicsErrorCode = "internal";
  let retryAfterSec: number | null = null;
  try {
    // 2. The connection, and the token of a Samsara room.
    const { data: conn, error: connError } = await admin
      .from("telematics_connections")
      .select("provider, config, feed_cursor")
      .eq("organization_id", org)
      .maybeSingle<ConnectionRow>();
    if (connError || !conn) throw new SyncStepError("connection");
    const simulator = conn.provider === "simulator";
    let token: string | null = null;
    if (conn.provider === "samsara") {
      token = await getRoomSecret(admin, org, TOKEN_SECRET);
      if (token === null) {
        const finished = await finish(admin, org, { ok: false, code: "no_token" });
        return { ...result, code: finished ? "no_token" : "internal" };
      }
    }

    // 3. The driver; a simulator room drives its own trucks and loads.
    const world = simulator ? await loadSimWorld(admin, org) : undefined;
    const driver = createDriver({ provider: conn.provider, config: conn.config ?? {} }, { token, fetch: opts.fetch, now, world });
    token = null;

    // 4. Vehicles, matched to the room's non-archived trucks.
    const vehicles = await driver.listVehicles({ deadline });
    const trucks = await readAll<MatchTruck>((from, to) =>
      admin
        .from("trucks")
        .select("id, unit_number, vin, external_vehicle_id")
        .eq("organization_id", org)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    );
    // A simulator vehicle is "sim-<truck id>": match it by that id, whatever provider id a truck stores.
    const matchable = simulator ? trucks.map((t) => ({ ...t, external_vehicle_id: `sim-${t.id}` })) : trucks;
    const { matched } = matchTrucks(matchable, vehicles);

    // 5. Positions since the stored cursor.
    const page = await driver.getPositions({ after: conn.feed_cursor, deadline });
    const planned = positionRows(page.positions, matched, now());
    result.rejected = planned.rejected;
    result.positions = await rpcCount(admin, "upsert_truck_positions", org, planned.rows);

    // 6. Hours of service, when the provider has them. A 403 is a state, not a failure.
    let hos: CapabilityState = "not_supported";
    if (driver.getHosClocks) {
      let clocks: TelematicsHosClock[] | null = null;
      try {
        clocks = await driver.getHosClocks({ deadline });
        hos = "available";
      } catch (e) {
        if (!(e instanceof TelematicsError && e.kind === "licence")) throw e;
        hos = "not_licensed";
      }
      if (clocks) {
        const drivers = await readAll<{ id: string; external_driver_id: string | null }>((from, to) =>
          admin.from("drivers").select("id, external_driver_id").eq("organization_id", org).is("archived_at", null).order("id").range(from, to),
        );
        const assignments = await readAll<{ id: string; driver_id: string; truck_id: string | null }>((from, to) =>
          admin
            .from("equipment_assignments")
            .select("id, driver_id, truck_id")
            .eq("organization_id", org)
            .eq("asset_type", "truck")
            .is("ended_at", null)
            .order("id")
            .range(from, to),
        );
        const truckDriver = new Map<string, string>();
        for (const a of assignments) if (a.truck_id) truckDriver.set(a.truck_id, a.driver_id);
        // Task 4 ruling: a simulator clock is "sim-<driver id>", so it lands on the load's driver.
        const matchable = simulator ? drivers.map((d) => ({ id: d.id, external_driver_id: d.external_driver_id ?? `sim-${d.id}` })) : drivers;
        const plannedClocks = clockRows(clocks, matchable, truckDriver, matched, now());
        result.rejectedClocks = plannedClocks.rejected;
        result.clocks = await rpcCount(admin, "upsert_driver_hos", org, plannedClocks.rows);
      }
    }

    // 7. Finish: the cursor and the capabilities are stored only now.
    const finished = await finish(admin, org, {
      ok: true,
      cursor: page.cursor,
      capabilities: { vehicles: vehicles.length, gps: "available", hos },
    });
    if (!finished) return { ...result, ok: false, code: "internal" };
    return { ...result, ok: true };
  } catch (e) {
    code = errorCodeOf(e);
    if (code === "rate_limited") {
      const said = e instanceof TelematicsError ? e.retryAfterSec : null;
      retryAfterSec = said ?? DEFAULT_RETRY_AFTER_SEC;
    }
  }
  const finished = await finish(admin, org, { ok: false, code, retryAfterSec });
  return { ...result, ok: false, code: finished ? code : "internal" };
}

/**
 * Syncs every enabled room, one at a time in rotated order, within one
 * deadline. A room is not started with less than ROOM_HEADROOM_MS left; it is
 * reported as skipped "budget". One room's failure never stops the next.
 * Throws only when the room list itself cannot be read.
 */
export async function runSweep(admin: SupabaseClient, opts: SyncOptions = {}): Promise<RoomSyncResult[]> {
  const now = opts.now ?? (() => new Date());
  const deadline = opts.deadline ?? deadlineIn(SYNC_BUDGET_MS);
  const { data, error } = await admin.rpc("telematics_enabled_rooms");
  if (error || !Array.isArray(data)) throw new Error("telematics_rooms_unavailable");
  const ids = (data as unknown[])
    .map((r) => (typeof r === "string" ? r : r && typeof r === "object" ? Object.values(r)[0] : null))
    .filter((r): r is string => typeof r === "string");

  const results: RoomSyncResult[] = [];
  for (const id of rotateRooms(ids, now())) {
    if (deadline.remainingMs() < ROOM_HEADROOM_MS) {
      results.push({ organizationId: id, ok: false, skipped: "budget", positions: 0, clocks: 0 });
      continue;
    }
    try {
      results.push(await runRoomSync(admin, id, { now, deadline, fetch: opts.fetch }));
    } catch {
      // runRoomSync does not throw; this keeps the sweep going if that ever changes.
      results.push({ organizationId: id, ok: false, positions: 0, clocks: 0, code: "internal" });
    }
  }
  return results;
}
