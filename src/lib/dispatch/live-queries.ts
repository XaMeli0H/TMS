import "server-only";
import { etaExtension } from "@/components/loads/eta-column";
import { todayIn } from "@/lib/format/datetime";
import { isHidden } from "@/lib/grid/prefs";
import type { ColumnPrefs } from "@/lib/grid/types";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { roadEtaEnabled, roadMiles } from "@/lib/maps/apple-distance";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import type { DistanceSource } from "./distance";
import type { StopEstimate } from "./eta";
import { weekRange } from "./kpis";
import { buildLiveModel, stopsByLoad, type LiveModel } from "./live-model";
import { loadEstimate, loadEstimates, queueChain, type TruckMate } from "./load-estimate";
import { roadDistanceFor } from "./road-distance";

// Reads of the live layer, as the signed-in user (RLS and the views' gates
// apply). Every read names the active room (.eq("organization_id", …)); the
// growing sets are read page by page with a total order; id lists go in
// chunks of 200 so request URLs stay short. A failed read throws (the page's
// error boundary shows it).
//
// Who reads what: load_list and load_stop_list need loads:view;
// live_truck_list needs dispatch:view; truck_positions and driver_hos need
// loads:view or dispatch:view (migration 0009).

/** Ids per `.in()` filter: keeps each request URL well under limits (200 uuids ≈ 7.5 kB). */
const CHUNK = 200;

type Db = Awaited<ReturnType<typeof createClient>>;
/** What the list-side estimate reads of a load (the loads grid passes its narrowed rows; /live its full ones). */
type ListLoad = Pick<LoadListRow, "id" | "load_number" | "status" | "driver_id" | "truck_id" | "first_pickup_at" | "last_delivery_at" | "last_delivery_end">;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

async function rethrow<T>(what: string, p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    console.error(`[live] ${what} failed:`, e instanceof Error ? e.message : e);
    throw new Error(`${what} failed`);
  }
}

/** Stops of the given loads of the room, chunked, each chunk paged by (load_id, sequence, id). */
async function stopsOf(db: Db, organizationId: string, loadIds: readonly string[]): Promise<LoadStopView[]> {
  const out: LoadStopView[] = [];
  for (const ids of chunks([...new Set(loadIds)])) {
    out.push(
      ...(await readAll<LoadStopView>((from, to) =>
        db.from("load_stop_list").select("*").eq("organization_id", organizationId).in("load_id", ids).order("load_id").order("sequence").order("id").range(from, to),
      )),
    );
  }
  return out;
}

async function positionsOf(db: Db, organizationId: string, truckIds: readonly string[]): Promise<TruckPosition[]> {
  const out: TruckPosition[] = [];
  for (const ids of chunks([...new Set(truckIds)])) {
    out.push(...(await readAll<TruckPosition>((from, to) => db.from("truck_positions").select("*").eq("organization_id", organizationId).in("truck_id", ids).order("truck_id").range(from, to))));
  }
  return out;
}

async function clocksOf(db: Db, organizationId: string, driverIds: readonly string[]): Promise<DriverHos[]> {
  const out: DriverHos[] = [];
  for (const ids of chunks([...new Set(driverIds)])) {
    out.push(...(await readAll<DriverHos>((from, to) => db.from("driver_hos").select("*").eq("organization_id", organizationId).in("driver_id", ids).order("driver_id").range(from, to))));
  }
  return out;
}

/** The live_truck_list columns the live screen reads (no select *): LiveTruckRow, the plate included. */
export const LIVE_TRUCK_COLUMNS =
  "truck_id, organization_id, unit_number, plate_number, truck_status, driver_id, driver_name, active_load_id, is_free, lat, lng, heading_deg, speed_mph, located_at, location_label, duty_status, drive_remaining_min, shift_remaining_min, cycle_remaining_min, hos_captured_at, co_driver_id, co_driver_name";

const MATE_COLUMNS = "id, load_number, status, truck_id, first_pickup_at, last_delivery_at, last_delivery_end";

/**
 * The active loads of the given trucks in the room (chunked, paged by id):
 * what the truck-load rule needs to tell a truck's load from one queued
 * behind it (fix wave C-1).
 */
async function matesOf(db: Db, organizationId: string, truckIds: readonly string[]): Promise<TruckMate[]> {
  const out: TruckMate[] = [];
  for (const ids of chunks([...new Set(truckIds)])) {
    out.push(
      ...(await readAll<TruckMate>((from, to) =>
        db
          .from("load_list")
          .select(MATE_COLUMNS)
          .eq("organization_id", organizationId)
          .in("status", [...ACTIVE_STATUSES])
          .in("truck_id", ids)
          .order("id")
          .range(from, to),
      )),
    );
  }
  return out;
}

/**
 * Road miles for the pairs the estimates in `run` measure (one lookup per
 * render, apple-distance.ts), or undefined (the straight line, exactly as
 * before) when road estimates are off or Apple is not configured. Never
 * throws: a pair without road miles keeps the straight line.
 */
async function roadDistance(run: (d: DistanceSource) => unknown): Promise<DistanceSource | undefined> {
  if (!roadEtaEnabled()) return undefined;
  return roadDistanceFor(run, (pairs) => roadMiles(pairs));
}

const isActive = (l: Pick<LoadListRow, "status">) => (ACTIVE_STATUSES as readonly string[]).includes(l.status);
const truckIdsOf = (loads: readonly Pick<LoadListRow, "truck_id">[]) => loads.flatMap((l) => (l.truck_id ? [l.truck_id] : []));
const driverIdsOf = (loads: readonly Pick<LoadListRow, "driver_id">[]) => loads.flatMap((l) => (l.driver_id ? [l.driver_id] : []));

/**
 * Everything /live draws, read once per render: the room's active loads
 * (load_list in ACTIVE_STATUSES), their stops, their trucks' fixes and their
 * drivers' hours (the same reads as the card and the grid: one rating per
 * load, fix wave W3), every live truck (live_truck_list: markers and free
 * trucks only) and the linehaul of the non-cancelled loads whose first pickup
 * falls in this week (Monday to Monday in the room's zone). The live trucks
 * and the active loads are returned as read too: the unit card's input.
 */
export async function getLiveData(
  organizationId: string,
  tz: string,
  now: Date,
  displayTz: string = tz,
): Promise<LiveModel & { stopsByLoad: Record<string, LoadStopView[]>; liveTrucks: LiveTruckRow[]; activeLoads: LoadListRow[] }> {
  const db = await createClient();
  const week = weekRange(todayIn(tz, now), tz);
  const [loads, trucks, weekLoads] = await Promise.all([
    rethrow(
      "active loads read",
      readAll<LoadListRow>((from, to) =>
        db
          .from("load_list")
          .select("*")
          .eq("organization_id", organizationId)
          .in("status", [...ACTIVE_STATUSES])
          .order("id")
          .range(from, to),
      ),
    ),
    rethrow(
      "live trucks read",
      readAll<LiveTruckRow>((from, to) => db.from("live_truck_list").select(LIVE_TRUCK_COLUMNS).eq("organization_id", organizationId).order("truck_id").range(from, to)),
    ),
    rethrow(
      "week linehaul read",
      readAll<{ id: string; linehaul_cents: number }>((from, to) =>
        db
          .from("load_list")
          .select("id, linehaul_cents")
          .eq("organization_id", organizationId)
          .neq("status", "cancelled")
          // Imported history (0031) is not this week's work.
          .is("imported_at", null)
          .gte("first_pickup_at", week.gte)
          .lt("first_pickup_at", week.lt)
          .order("id")
          .range(from, to),
      ),
    ),
  ]);
  const truckIds = truckIdsOf(loads);
  const driverIds = driverIdsOf(loads);
  const [stops, positions, clocks] = await Promise.all([
    rethrow(
      "stops read",
      stopsOf(
        db,
        organizationId,
        loads.map((l) => l.id),
      ),
    ),
    truckIds.length ? rethrow("positions read", positionsOf(db, organizationId, truckIds)) : Promise.resolve([]),
    driverIds.length ? rethrow("hours read", clocksOf(db, organizationId, driverIds)) : Promise.resolve([]),
  ]);
  const linehaulWeekCents = weekLoads.reduce((sum, l) => sum + Number(l.linehaul_cents ?? 0), 0);
  const distance = await roadDistance((d) => loadEstimates({ loads, stops, positions, clocks, now, distance: d }));
  // The rows themselves too: the unit card (`?truck=`) reads its truck and that truck's loads from them, no second read.
  return { ...buildLiveModel({ now, loads, stops, trucks, positions, clocks, linehaulWeekCents, tz: displayTz, distance }), stopsByLoad: stopsByLoad(stops), liveTrucks: trucks, activeLoads: loads };
}

/**
 * The card's live data for one load (on /live and /loads): its truck's last
 * fix, its driver's hours, the estimate at its current stop (or the load it
 * is queued behind, from the truck's active loads), and the loads chained
 * with it on the truck (queueChain: no "is also on" line for those). Three small reads,
 * none for a load that is not active (delivered, cancelled, booked).
 */
export async function getLoadLiveInfo(
  organizationId: string,
  load: LoadListRow,
  stops: LoadStopView[],
  now: Date,
): Promise<{ estimate: StopEstimate | null; hos: DriverHos | null; position: TruckPosition | null; chained: string[] }> {
  if (!isActive(load)) return { estimate: null, hos: null, position: null, chained: [] };
  const db = await createClient();
  const [positions, clocks, mates] = await Promise.all([
    load.truck_id ? rethrow("position read", positionsOf(db, organizationId, [load.truck_id])) : Promise.resolve([]),
    load.driver_id ? rethrow("hours read", clocksOf(db, organizationId, [load.driver_id])) : Promise.resolve([]),
    load.truck_id ? rethrow("truck loads read", matesOf(db, organizationId, [load.truck_id])) : Promise.resolve([]),
  ]);
  const position = positions[0] ?? null;
  const hos = clocks[0] ?? null;
  const distance = await roadDistance((d) => loadEstimate({ load, stops, position, hos, mates, now, distance: d }));
  return { estimate: loadEstimate({ load, stops, position, hos, mates, now, distance }), hos, position, chained: queueChain(load, mates) };
}

/**
 * Estimates for the /loads grid and its export: the active rows only, with
 * one chunked read each for their stops, their trucks' fixes and their
 * drivers' hours (not one read per row).
 */
export async function estimatesFor(organizationId: string, rows: readonly ListLoad[], now: Date): Promise<Map<string, StopEstimate>> {
  const active = rows.filter(isActive);
  const out = new Map<string, StopEstimate>();
  if (active.length === 0) return out;
  const db = await createClient();
  const truckIds = truckIdsOf(active);
  const driverIds = driverIdsOf(active);
  const [stops, positions, clocks, mates] = await Promise.all([
    rethrow(
      "stops read",
      stopsOf(
        db,
        organizationId,
        active.map((l) => l.id),
      ),
    ),
    truckIds.length ? rethrow("positions read", positionsOf(db, organizationId, truckIds)) : Promise.resolve([]),
    driverIds.length ? rethrow("hours read", clocksOf(db, organizationId, driverIds)) : Promise.resolve([]),
    // The trucks' other active loads, also those outside the exported or shown rows.
    truckIds.length ? rethrow("truck loads read", matesOf(db, organizationId, truckIds)) : Promise.resolve([]),
  ]);
  const distance = await roadDistance((d) => loadEstimates({ loads: active, stops, positions, clocks, mates, now, distance: d }));
  for (const [id, e] of loadEstimates({ loads: active, stops, positions, clocks, mates, now, distance })) if (e) out.set(id, e);
  return out;
}

/**
 * The grid's estimates (/loads and its export): none, and no read, when the
 * member has hidden the ETA column; on a failed read the cells degrade to
 * "—" and the failure is logged, the list itself still renders. (/live
 * reads through getLiveData and keeps throwing: it is the screen's data.)
 */
export async function gridEstimates(organizationId: string, rows: readonly ListLoad[], now: Date, prefs: ColumnPrefs | null): Promise<Map<string, StopEstimate>> {
  if (isHidden(etaExtension(new Map()).columns[0], prefs)) return new Map();
  try {
    return await estimatesFor(organizationId, rows, now);
  } catch (e) {
    console.error("[live] grid estimates skipped:", e instanceof Error ? e.message : e);
    return new Map();
  }
}

/**
 * The card's live data on /loads (polish A, item 10): getLoadLiveInfo, or
 * null when a telematics read fails (logged), so the card renders without its
 * live additions and every other part of it still works. /live calls
 * getLoadLiveInfo itself and keeps throwing.
 */
export async function cardLiveInfo(organizationId: string, load: LoadListRow, stops: LoadStopView[], now: Date): Promise<Awaited<ReturnType<typeof getLoadLiveInfo>> | null> {
  try {
    return await getLoadLiveInfo(organizationId, load, stops, now);
  } catch (e) {
    console.error("[live] card live info skipped:", e instanceof Error ? e.message : e);
    return null;
  }
}
