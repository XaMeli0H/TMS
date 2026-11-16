// "Add new vehicles automatically": the sweep's side of "Add N trucks".
//
// When a Samsara room has the switch on, the sweep checks it at most once per
// 15 minutes, with the vehicle list its sync has just read (no extra provider
// call). The check is claimed in the database (claim_telematics_auto_import:
// the claim is the new auto_import_checked_at, so of two concurrent sweeps
// one wins). It plans and writes with the button's own code (fleet-import.ts:
// planFleetImport, runFleetImport, plannedTruckValues); each truck goes
// through the service-only telematics_import_truck under the claim, and
// finish_telematics_auto_import fills empty plates of linked trucks, stores
// the result (counts and a code, never provider text) and audits with no
// actor, only when something changed. Vehicles the plan refuses are simply
// planned again at the next check; nothing is written for them.
//
// A vehicle that disappears from the provider is never touched: the import
// only creates trucks and fills empty plates.
//
// The simulator never imports: its vehicles are the room's own trucks.
//
// Nothing here throws: a failed check is stored on the connection (code only)
// and the room's position sync goes on.
//
// No `server-only`: the sync core imports it, and the seed imports the core.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Deadline } from "./budget";
import { planFleetImport, plateFills, runFleetImport, type ImportInsertResult } from "./fleet-import";
import { matchTrucks, type MatchTruck } from "./match";
import type { TelematicsErrorCode, TelematicsProvider, TelematicsVehicle } from "./types";

/** At most one automatic check per room in this long (the database enforces it). */
export const AUTO_IMPORT_INTERVAL_MS = 15 * 60_000;
/** Trucks are no longer written with less than this left of the sweep's deadline (positions and hours still need it). */
export const AUTO_IMPORT_HEADROOM_MS = 20_000;

/** The connection columns the decision needs. */
export type AutoImportConnection = {
  provider: TelematicsProvider;
  auto_import?: boolean | null;
  auto_import_checked_at?: string | null;
};

/** A truck as the import reads it: the matching columns and its plate. */
export type ImportTruck = MatchTruck & { plate_number?: string | null };

export interface AutoImportResult {
  /** Trucks created by this check. */
  added: number;
  /** Vehicles the check left out (the plan's refusals, taken meanwhile, not tried). */
  skipped: number;
  /** Linked trucks whose empty plate was filled. */
  plates: number;
  /** Why the check failed; "stale_claim" when the claim was no longer the room's (nothing more was stored). */
  code?: TelematicsErrorCode | "stale_claim";
}

/**
 * Whether the sweep should try to claim the room's automatic check now: a
 * Samsara connection with the switch on, never checked or checked at least
 * 15 minutes ago. Pure; the database decides again when claiming.
 */
export function autoImportDue(c: AutoImportConnection, now: Date): boolean {
  if (c.provider !== "samsara" || c.auto_import !== true) return false;
  if (!c.auto_import_checked_at) return true;
  const at = Date.parse(c.auto_import_checked_at);
  return !Number.isFinite(at) || now.getTime() - at >= AUTO_IMPORT_INTERVAL_MS;
}

/** The claim of the room's check (an instant, as the database returned it), or null. Never throws. */
export async function claimAutoImport(admin: SupabaseClient, org: string): Promise<string | null> {
  try {
    const { data, error } = await admin.rpc("claim_telematics_auto_import", { p_org: org });
    return !error && typeof data === "string" && data !== "" ? data : null;
  } catch {
    return null;
  }
}

/** Ends the check: plates, result, audit. The plates filled, "stale", or "failed". Never throws. */
async function finish(
  admin: SupabaseClient,
  org: string,
  claim: string,
  f: { code: TelematicsErrorCode | null; truckIds: string[]; skipped: number; plates: { truck_id: string; plate: string }[] },
): Promise<number | "stale" | "failed"> {
  try {
    const { data, error } = await admin.rpc("finish_telematics_auto_import", {
      p_org: org,
      p_claim: claim,
      p_code: f.code,
      p_truck_ids: f.truckIds,
      p_skipped: f.skipped,
      p_plates: f.plates,
    });
    if (error) return "failed";
    return typeof data === "number" ? data : "stale";
  } catch {
    return "failed";
  }
}

/** Records a check that could not read the provider's list: the code only. Never throws. */
export async function failAutoImport(admin: SupabaseClient, org: string, claim: string, code: TelematicsErrorCode): Promise<AutoImportResult> {
  const r = await finish(admin, org, claim, { code, truckIds: [], skipped: 0, plates: [] });
  return { added: 0, skipped: 0, plates: 0, code: r === "stale" ? "stale_claim" : code };
}

/** One truck through telematics_import_truck under the claim. */
function insertUnder(admin: SupabaseClient, org: string, claim: string) {
  return async (values: Record<string, string | number | null>): Promise<ImportInsertResult> => {
    const { data, error } = await admin.rpc("telematics_import_truck", { p_org: org, p_claim: claim, p_row: values });
    if (error) return { kind: "failed", code: "internal" };
    const status = data && typeof data === "object" ? (data as { status?: unknown }).status : null;
    const id = data && typeof data === "object" ? (data as { id?: unknown }).id : null;
    if (status === "created" && typeof id === "string") return { kind: "created", id };
    if (status === "taken" || status === "invalid") return { kind: "taken" };
    if (status === "stale") return { kind: "failed", code: "stale_claim" };
    return { kind: "failed", code: "internal" };
  };
}

/**
 * The check holding `claim`: plans the provider's `vehicles` against the
 * room's non-archived `trucks` exactly as "Add N trucks" does, writes the new
 * trucks while the deadline allows, then finishes. Never throws.
 */
export async function runAutoImport(
  admin: SupabaseClient,
  org: string,
  claim: string,
  vehicles: readonly TelematicsVehicle[],
  trucks: readonly ImportTruck[],
  deadline: Deadline,
): Promise<AutoImportResult> {
  let truckIds: string[] = [];
  let skipped = 0;
  let code: TelematicsErrorCode | null = null;
  let stale = false;
  let plates: { truck_id: string; plate: string }[] = [];
  try {
    const plan = planFleetImport(vehicles, trucks);
    const run = await runFleetImport(plan, insertUnder(admin, org, claim), { stop: () => deadline.remainingMs() < AUTO_IMPORT_HEADROOM_MS });
    truckIds = run.created;
    skipped = run.skipped;
    if (run.failure === "stale_claim") stale = true;
    else if (run.failure) code = "internal";
    plates = plateFills(vehicles, trucks, matchTrucks(trucks, vehicles).matched);
  } catch {
    code = "internal";
  }
  if (stale) return { added: truckIds.length, skipped, plates: 0, code: "stale_claim" };
  const r = await finish(admin, org, claim, { code, truckIds, skipped, plates });
  if (r === "stale") return { added: truckIds.length, skipped, plates: 0, code: "stale_claim" };
  if (r === "failed") return { added: truckIds.length, skipped, plates: 0, code: "internal" };
  return { added: truckIds.length, skipped, plates: r, ...(code ? { code } : {}) };
}
