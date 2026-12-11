// One room's telematics sync, and the sweep over every enabled room.
//
// This is the one place that works across rooms, with the service client
// (row-level security does not apply). The room list comes only from
// telematics_enabled_rooms(); every other read names the room in the same
// chain (`.eq("organization_id", organizationId)`) and every function call
// passes it as p_org. Writes go only through service-only functions:
// claim_telematics_sync, upsert_truck_positions, upsert_driver_hos,
// upsert_truck_vitals, upsert_trailer_positions, upsert_truck_camera_stills and finish_telematics_sync (plus the room-bound delete of contradicted trailer points), and, for a room with "Add new vehicles
// automatically" on, at most once per 15 minutes, the automatic import's
// three (auto-import.ts). Telematics never touches loads (spec 10а.3).
//
// The provider token is read only for a Samsara room, only through
// secret-store, and handed to the driver in memory. What is stored or returned
// about a failure is a code and our own sentence for it, never provider text
// or an error's message.
//
// No `server-only`: the seed imports this with its own service client.

import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "@/lib/supabase/paged";
import { autoImportDue, claimAutoImport, failAutoImport, runAutoImport, type AutoImportResult, type ImportTruck } from "./auto-import";
import { deadlineIn, ROOM_HEADROOM_MS, SYNC_BUDGET_MS, type Deadline } from "./budget";
import { createDriver } from "./driver";
import { fillRecentActualMiles } from "./odometer";
import { errorCodeOf, TelematicsError } from "./errors";
import { matchTrucks } from "./match";
import { readRetrievedStills, type OpenRetrieval } from "./photo-retrieval";
import { matchTrailers, type TrailerMatch } from "./trailer-match";
import { getRoomSecret, TOKEN_SECRET } from "./secret-store";
import { clockRows, positionRows, rotateRooms, syncErrorText, stillRows, trailerPositionRows, vitalRows, type ClockRejects, type PositionRejects, type StillRejects, type TrailerPositionRejects, type VitalRejects } from "./sync-plan";
import { TelematicsIncomplete } from "./types";
import type {
  CapabilityReport,
  CapabilityState,
  TelematicsConfig,
  TelematicsErrorCode,
  TelematicsHosClock,
  TelematicsProvider,
  TelematicsVehicle,
} from "./types";
import { isInTransit, truckLoads } from "@/lib/dispatch/truck-load";
import { loadSimWorld, readActiveLoads } from "./world";

/** Without a Retry-After from the provider, wait this long after a 429. */
export const DEFAULT_RETRY_AFTER_SEC = 60;
/** Rows per upsert call (the functions take at most 5000). */
const UPSERT_CHUNK = 1000;
/** Trailer ids per delete call (they travel in the URL). */
const DROP_CHUNK = 100;
/** The vitals, trailer and camera still steps start only with at least this much of the deadline left (the run still has to finish). */
const VITALS_MIN_REMAINING_MS = 3_000;
/** Open photo requests read per run: one per truck at most (0052 partial unique index). */
const PHOTO_REQUESTS_MAX = 1000;

/**
 * What a room's run ended with: a provider or sync error code, or
 * "stale_claim" when the run's claim was no longer the room's at finish (its
 * 2-minute lease was taken over, or settings reset the state): nothing of
 * that finish was stored.
 */
export type SyncResultCode = TelematicsErrorCode | "stale_claim";

export interface RoomSyncResult {
  organizationId: string;
  ok: boolean;
  skipped?: "not_claimed" | "budget";
  /** Rows the database wrote (a fix older than the stored one counts 0). */
  positions: number;
  clocks: number;
  /** Rows the database wrote for fuel and engine state (a reading older than the stored one counts 0). */
  vitals?: number;
  /** Why the best-effort vitals step did not run to the end: "budget" (too little time left) or a code. Never changes `ok`. */
  vitalsSkipped?: "budget" | TelematicsErrorCode;
  /** Rows the database wrote for trailer points (a fix older than the stored one counts 0). */
  trailers?: number;
  /** Why the best-effort trailer step did not run to the end: "budget" or a code. Never changes `ok`. */
  trailersSkipped?: "budget" | TelematicsErrorCode;
  /** Stored trailer points this run's read contradicted and removed (only when there were any). */
  trailersDropped?: number;
  /** Rows the database wrote for the trucks' latest road-camera still. Each call brings a fresh link, so this counts roughly the trucks with a still, every minute. */
  stills?: number;
  /** Why the best-effort still step did not run to the end: "budget" or a code. Never changes `ok`. */
  stillsSkipped?: "budget" | TelematicsErrorCode;
  code?: SyncResultCode;
  /** Provider positions dropped before writing (see sync-plan.ts). */
  rejected?: PositionRejects;
  /** Provider clocks dropped before writing. */
  rejectedClocks?: ClockRejects;
  /** Fuel and engine readings dropped before writing. */
  rejectedVitals?: VitalRejects;
  /** Trailer fixes dropped before writing. */
  rejectedTrailers?: TrailerPositionRejects;
  /** Camera stills dropped before writing. */
  rejectedStills?: StillRejects;
  /** The automatic import's check, when this run held one. */
  autoImport?: AutoImportResult;
}

export interface SyncOptions {
  now?: () => Date;
  deadline?: Deadline;
  fetch?: typeof fetch;
}

type ConnectionRow = {
  provider: TelematicsProvider;
  config: TelematicsConfig | null;
  feed_cursor: string | null;
  auto_import: boolean | null;
  auto_import_checked_at: string | null;
};

/** A failure of our own database calls: reported as "internal", never with its text. */
class SyncStepError extends Error {
  constructor(step: string) {
    super(step);
    this.name = "SyncStepError";
  }
}

async function rpcCount(admin: SupabaseClient, fn: "upsert_truck_positions" | "upsert_driver_hos" | "upsert_truck_vitals" | "upsert_trailer_positions" | "upsert_truck_camera_stills", org: string, rows: readonly object[]): Promise<number> {
  let written = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const { data, error } = await admin.rpc(fn, { p_org: org, p_rows: rows.slice(i, i + UPSERT_CHUNK) });
    if (error) throw new SyncStepError(fn);
    written += typeof data === "number" ? data : 0;
  }
  return written;
}

const CLAIM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A simulator trailer is "sim-<trailer id>": it links to that trailer, whatever the unit number. */
function simulatorTrailerMatches(trailers: readonly { id: string }[], list: readonly { externalId: string }[]): TrailerMatch[] {
  const ids = new Set(trailers.map((t) => t.id));
  const out: TrailerMatch[] = [];
  for (const r of list) {
    const id = r.externalId.startsWith("sim-") ? r.externalId.slice(4) : null;
    if (id !== null && ids.has(id)) out.push({ trailerId: id, externalId: r.externalId });
  }
  return out;
}

/**
 * Removes the room's stored trailer points that the provider's complete trailer
 * list contradicts: the stored Samsara id is in the list but is not linked to
 * that row's trailer (renamed, ambiguous now, or linked to another trailer). A
 * stored id absent from the complete list is a trailer Samsara no longer has:
 * its last point is kept, and once it is over 24 hours old the card reads it
 * as "Last seen" (trailer-pairing.ts). Each delete names the room, the judged
 * Samsara id and the judged trailers, so it removes exactly the rows judged.
 * Returns the number of rows removed.
 */
async function dropContradicted(
  admin: SupabaseClient,
  org: string,
  listedIds: ReadonlySet<string>,
  matched: readonly TrailerMatch[],
): Promise<number> {
  const linked = new Map(matched.map((m) => [m.externalId, m.trailerId]));
  const stored = await readAll<{ trailer_id: string; external_trailer_id: string | null }>((from, to) =>
    admin.from("trailer_positions").select("trailer_id, external_trailer_id").eq("organization_id", org).order("trailer_id").range(from, to),
  );
  const byExternal = new Map<string, string[]>();
  for (const r of stored) {
    const ext = r.external_trailer_id;
    if (ext === null || !listedIds.has(ext) || linked.get(ext) === r.trailer_id) continue;
    byExternal.set(ext, [...(byExternal.get(ext) ?? []), r.trailer_id]);
  }
  let dropped = 0;
  for (const [ext, ids] of byExternal) {
    for (let i = 0; i < ids.length; i += DROP_CHUNK) {
      const { data, error } = await admin
        .from("trailer_positions")
        .delete()
        .eq("organization_id", org)
        .eq("external_trailer_id", ext)
        .in("trailer_id", ids.slice(i, i + DROP_CHUNK))
        .select("trailer_id");
      if (error) throw new SyncStepError("trailer_positions");
      dropped += Array.isArray(data) ? data.length : 0;
    }
  }
  return dropped;
}

/**
 * Releases claim `claim` of room `org`, once, never retried. "done": stored;
 * "stale": the claim was no longer the room's, nothing changed; "failed": the
 * call failed (the claim then expires after 2 minutes). Never throws.
 * `cursor` must be the cursor of positions already written in this run, or null.
 */
async function finish(
  admin: SupabaseClient,
  org: string,
  claim: string,
  f: { ok: boolean; code?: TelematicsErrorCode; cursor?: string | null; retryAfterSec?: number | null; capabilities?: CapabilityReport | null },
): Promise<"done" | "stale" | "failed"> {
  try {
    const { data, error } = await admin.rpc("finish_telematics_sync", {
      p_org: org,
      p_claim: claim,
      p_ok: f.ok,
      p_code: f.ok ? null : (f.code ?? "internal"),
      p_error: f.ok ? null : syncErrorText(f.code ?? "internal"),
      p_cursor: f.cursor ?? null,
      p_retry_after_sec: f.retryAfterSec ?? null,
      p_capabilities: f.capabilities ?? null,
    });
    if (error) return "failed";
    return data === true ? "done" : "stale";
  } catch {
    return "failed";
  }
}

/** The result code after a finish that should have stored `code`. */
function finishedCode(outcome: "done" | "stale" | "failed", code: TelematicsErrorCode): SyncResultCode {
  return outcome === "done" ? code : outcome === "stale" ? "stale_claim" : "internal";
}

/**
 * Syncs room `organizationId` once: claim → connection and token → driver →
 * vehicles → match → positions → write → clocks → write → vitals → write →
 * trailer points → write → camera stills → write → finish. The vitals, trailer and still steps are best effort: whatever fails in them is reported as
 * a code in `vitalsSkipped` / `trailersSkipped` / `stillsSkipped` and never fails the run. Never throws; whatever fails after the claim, the claim is released by finish.
 */
/**
 * The open photo requests of the matched trucks: by vehicle id, the time each was asked (`since`), and
 * the ones that carry the provider's request id (`byId`). Undefined when none.
 */
async function openPhotoRequests(
  admin: SupabaseClient,
  org: string,
  matched: readonly { truckId: string; externalId: string }[],
): Promise<{ since: Record<string, string>; byId: OpenRetrieval[] } | undefined> {
  const { data, error } = await admin
    .from("truck_photo_requests")
    .select("truck_id, requested_at, retrieval_id")
    .eq("organization_id", org)
    .is("fulfilled_at", null)
    .order("requested_at")
    .limit(PHOTO_REQUESTS_MAX);
  if (error) throw new SyncStepError("photo_requests");
  const vehicleOf = new Map(matched.map((m) => [m.truckId, m.externalId]));
  const since: Record<string, string> = {};
  const byId: OpenRetrieval[] = [];
  for (const r of (data ?? []) as { truck_id: string; requested_at: string; retrieval_id?: string | null }[]) {
    const v = vehicleOf.get(r.truck_id);
    if (v === undefined) continue;
    since[v] = r.requested_at;
    if (r.retrieval_id) byId.push({ vehicleId: v, retrievalId: r.retrieval_id, requestedAt: r.requested_at });
  }
  return Object.keys(since).length > 0 ? { since, byId } : undefined;
}

/**
 * Of the stills read by request id, the trucks whose stored still is older, or absent: the ones
 * that get a new image. Read before the write. The others' requests stay open for the card's
 * check, which tells the dispatcher that the camera had nothing newer. A failed read names no
 * truck (those requests wait for the next run) and never costs the run its stills.
 */
async function trucksGettingNewer(admin: SupabaseClient, org: string, rows: readonly { truck_id: string; taken_at: string }[]): Promise<string[]> {
  const { data, error } = await admin
    .from("truck_camera_stills")
    .select("truck_id, taken_at")
    .eq("organization_id", org)
    .in("truck_id", rows.map((r) => r.truck_id));
  if (error) return [];
  const stored = new Map(((data ?? []) as { truck_id: string; taken_at: string }[]).map((r) => [r.truck_id, Date.parse(r.taken_at)]));
  return rows.filter((r) => !((stored.get(r.truck_id) ?? Number.NEGATIVE_INFINITY) >= Date.parse(r.taken_at))).map((r) => r.truck_id);
}

/** Closes the open requests of the trucks that got a requested still in this run. */
async function fulfilPhotoRequests(admin: SupabaseClient, org: string, truckIds: readonly string[], at: Date): Promise<void> {
  const { error } = await admin
    .from("truck_photo_requests")
    .update({ fulfilled_at: at.toISOString() })
    .eq("organization_id", org)
    .in("truck_id", [...truckIds])
    .is("fulfilled_at", null);
  if (error) throw new SyncStepError("photo_requests");
}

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
  let claim: string;
  try {
    const { data, error } = await admin.rpc("claim_telematics_sync", { p_org: org, p_manual: opts.manual === true });
    if (error) return { ...result, code: "internal" };
    if (typeof data !== "string" || !CLAIM_ID.test(data)) return { ...result, skipped: "not_claimed" };
    claim = data;
  } catch {
    return { ...result, code: "internal" };
  }

  let code: TelematicsErrorCode = "internal";
  let retryAfterSec: number | null = null;
  // The cursor of positions this run has written: stored even if a later step fails (ruling 5).
  let writtenCursor: string | null = null;
  try {
    // 2. The connection, and the token of a Samsara room.
    const { data: conn, error: connError } = await admin
      .from("telematics_connections")
      .select("provider, config, feed_cursor, auto_import, auto_import_checked_at")
      .eq("organization_id", org)
      .maybeSingle<ConnectionRow>();
    if (connError || !conn) throw new SyncStepError("connection");
    const simulator = conn.provider === "simulator";
    let token: string | null = null;
    if (conn.provider === "samsara") {
      token = await getRoomSecret(admin, org, TOKEN_SECRET);
      if (token === null) {
        return { ...result, code: finishedCode(await finish(admin, org, claim, { ok: false, code: "no_token" }), "no_token") };
      }
    }

    // 3. The driver; a simulator room drives its own trucks and loads.
    const world = simulator ? await loadSimWorld(admin, org) : undefined;
    const driver = createDriver({ provider: conn.provider, config: conn.config ?? {} }, { token, fetch: opts.fetch, now, world });
    token = null;

    // 4. Vehicles, matched to the room's non-archived trucks. The automatic
    //    import's check (the sweep only, at most once per 15 minutes) is claimed
    //    first, so a list that fails is recorded on it too; it then adds the
    //    new vehicles from this same list. It never fails this run.
    const autoClaim = opts.manual !== true && autoImportDue(conn, now()) ? await claimAutoImport(admin, org) : null;
    const readTrucks = () =>
      readAll<ImportTruck>((from, to) =>
        admin
          .from("trucks")
          .select("id, unit_number, vin, external_vehicle_id, plate_number")
          .eq("organization_id", org)
          .is("archived_at", null)
          .order("id")
          .range(from, to),
      );
    let vehicles: TelematicsVehicle[];
    let trucks: ImportTruck[];
    try {
      vehicles = await driver.listVehicles({ deadline });
      trucks = await readTrucks();
    } catch (e) {
      if (autoClaim) result.autoImport = await failAutoImport(admin, org, autoClaim, errorCodeOf(e));
      throw e;
    }
    if (autoClaim) {
      result.autoImport = await runAutoImport(admin, org, autoClaim, vehicles, trucks, deadline);
      if (result.autoImport.added > 0) trucks = await readTrucks();
    }
    // A simulator vehicle is "sim-<truck id>": match it by that id, whatever provider id a truck stores.
    const matchable = simulator ? trucks.map((t) => ({ ...t, external_vehicle_id: `sim-${t.id}` })) : trucks;
    const { matched } = matchTrucks(matchable, vehicles);

    // 5. Positions since the stored cursor; after trucks were added, the latest
    //    of every vehicle, so a parked new truck gets its position now.
    const page = await driver.getPositions({ after: result.autoImport && result.autoImport.added > 0 ? null : conn.feed_cursor, deadline });
    const planned = positionRows(page.positions, matched, now());
    result.rejected = planned.rejected;
    result.positions = await rpcCount(admin, "upsert_truck_positions", org, planned.rows);
    // Every row this page produced is written (or there were none): its cursor may be kept.
    writtenCursor = page.cursor;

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
        // A clock that names no known driver lands on the truck's driver: the driver of the
        // truck's load by the truck-load rule when that load is IN TRANSIT, else the holder of
        // its open assignment (a planned load's driver may be driving another truck; fix wave
        // W3, follow-up 1). A simulator room never needs it: every clock names its driver.
        const truckDriver = new Map<string, string>();
        for (const a of assignments) if (a.truck_id) truckDriver.set(a.truck_id, a.driver_id);
        if (!simulator) {
          const { loads } = await readActiveLoads(admin, org);
          for (const [truckId, l] of truckLoads(loads.map((x) => ({ ...x, truckId: x.truck_id })))) {
            if (l.driver_id && isInTransit(l.status)) truckDriver.set(truckId, l.driver_id);
          }
        }
        // Task 4 ruling: a simulator clock is "sim-<driver id>", so it lands on the load's driver —
        // for every driver, a provider id stored for later use or not (final review B, minor 4).
        const matchable = simulator ? drivers.map((d) => ({ id: d.id, external_driver_id: `sim-${d.id}` })) : drivers;
        const plannedClocks = clockRows(clocks, matchable, truckDriver, matched, now());
        result.rejectedClocks = plannedClocks.rejected;
        result.clocks = await rpcCount(admin, "upsert_driver_hos", org, plannedClocks.rows);
      }
    }

    // 7. Fuel and engine state, when the provider has them. Best effort: only a code is kept,
    //    and nothing here touches the capabilities, last_error, retry_after or the cursor.
    result.vitals = 0;
    if (driver.getVitals) {
      if (deadline.remainingMs() < VITALS_MIN_REMAINING_MS) {
        result.vitalsSkipped = "budget";
      } else {
        try {
          const read = await driver.getVitals({ deadline });
          const plannedVitals = vitalRows(read, matched, now());
          result.rejectedVitals = plannedVitals.rejected;
          result.vitals = await rpcCount(admin, "upsert_truck_vitals", org, plannedVitals.rows);
        } catch (e) {
          result.vitalsSkipped = errorCodeOf(e);
        }
      }
    }

    // 7b. Trailer points, when the provider has them. Best effort like step 7: only a code is kept.
    //     Trailers are linked over the provider's COMPLETE list (a name that fits a TMS trailer
    //     with another name links nothing, even when that other trailer reports no point), then
    //     the points are read. A list or a read cut short (deadline, page cap) writes and drops
    //     nothing and is reported as "budget". A simulator's trailers link by "sim-<id>".
    result.trailers = 0;
    if (driver.listTrailers && driver.getTrailerPositions) {
      if (deadline.remainingMs() < VITALS_MIN_REMAINING_MS) {
        result.trailersSkipped = "budget";
      } else {
        try {
          const listed = await driver.listTrailers({ deadline });
          if (listed.length > 0) {
            const trailers = await readAll<{ id: string; unit_number: string }>((from, to) =>
              admin.from("trailers").select("id, unit_number").eq("organization_id", org).is("archived_at", null).order("id").range(from, to),
            );
            const matchedTrailers = simulator
              ? simulatorTrailerMatches(trailers, listed)
              : matchTrailers(trailers, listed.map((r) => ({ externalId: r.externalId, name: r.name }))).matched;
            // Read before any write: a cut read stops the step with nothing written or dropped.
            const read = matchedTrailers.length > 0 ? await driver.getTrailerPositions({ deadline }) : [];
            if (read.length > 0) {
              const plannedTrailers = trailerPositionRows(read, matchedTrailers, now());
              result.rejectedTrailers = plannedTrailers.rejected;
              result.trailers = await rpcCount(admin, "upsert_trailer_positions", org, plannedTrailers.rows);
            }
            const dropped = await dropContradicted(admin, org, new Set(listed.map((r) => r.externalId)), matchedTrailers);
            if (dropped > 0) result.trailersDropped = dropped;
          }
        } catch (e) {
          result.trailersSkipped = e instanceof TelematicsIncomplete ? "budget" : errorCodeOf(e);
        }
      }
    }

    // 7c. The linked trucks' latest road-camera still, when the provider has them. Best effort
    //     like 7b: only a code is kept. The provider's link is stored for the server alone.
    result.stills = 0;
    if (driver.getCameraStills) {
      if (deadline.remainingMs() < VITALS_MIN_REMAINING_MS) {
        result.stillsSkipped = "budget";
      } else {
        try {
          const vehicleIds = [...new Set(matched.map((m) => m.externalId))];
          // Open photo requests (0052) of the linked trucks: their time tells the read which new
          // images were asked for; a requested still written now closes its truck's request.
          const open = vehicleIds.length > 0 ? await openPhotoRequests(admin, org, matched) : undefined;
          const requestedSince = open?.since;
          const listed = vehicleIds.length > 0 ? await driver.getCameraStills({ vehicleIds, deadline, ...(requestedSince ? { requestedSince } : {}) }) : [];
          // The requests' own ids too: the provider's closest frame may be older than the request, and
          // then the list never shows it as the asked one. Such an image closes its truck's request
          // when it is newer than the still the truck has; otherwise the request is left to the card.
          const retrieved = open ? await readRetrievedStills(driver, open.byId, { now: now(), deadline, minRemainingMs: VITALS_MIN_REMAINING_MS }) : [];
          const read = retrieved.length > 0 ? [...listed, ...retrieved] : listed;
          const byIdRows = retrieved.length > 0 ? stillRows(retrieved, matched, now()).rows : [];
          const newer = byIdRows.length > 0 ? await trucksGettingNewer(admin, org, byIdRows) : [];
          if (read.length > 0) {
            const plannedStills = stillRows(read, matched, now());
            result.rejectedStills = plannedStills.rejected;
            result.stills = await rpcCount(admin, "upsert_truck_camera_stills", org, plannedStills.rows);
            // From the list: a requested image (it was taken after the request). By id: only a newer one.
            const listedRows = retrieved.length > 0 ? stillRows(listed, matched, now()).rows : plannedStills.rows;
            const answered = new Set(listedRows.filter((r) => r.kind === "requested").map((r) => r.truck_id));
            for (const id of newer) answered.add(id);
            if (requestedSince && answered.size > 0) await fulfilPhotoRequests(admin, org, [...answered], now());
          }
        } catch (e) {
          result.stillsSkipped = e instanceof TelematicsIncomplete ? "budget" : errorCodeOf(e);
        }
      }
    }

    // 8. Finish: the capabilities are stored only now.
    const outcome = await finish(admin, org, claim, {
      ok: true,
      cursor: writtenCursor,
      capabilities: { vehicles: vehicles.length, gps: "available", hos },
    });
    if (outcome !== "done") return { ...result, ok: false, code: outcome === "stale" ? "stale_claim" : "internal" };
    return { ...result, ok: true };
  } catch (e) {
    code = errorCodeOf(e);
    if (code === "rate_limited") {
      const said = e instanceof TelematicsError ? e.retryAfterSec : null;
      retryAfterSec = said ?? DEFAULT_RETRY_AFTER_SEC;
    }
  }
  const outcome = await finish(admin, org, claim, { ok: false, code, retryAfterSec, cursor: writtenCursor });
  return { ...result, ok: false, code: finishedCode(outcome, code) };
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
  // 0044: actual miles of recently delivered loads the step's own fill missed.
  // Last and best-effort: it never takes time from a room or fails the sweep.
  if (deadline.remainingMs() >= ROOM_HEADROOM_MS) {
    try {
      await fillRecentActualMiles(admin, ids, { now: () => now().getTime(), deadline, fetch: opts.fetch });
    } catch {
      // The next sweep tries again.
    }
  }
  return results;
}
