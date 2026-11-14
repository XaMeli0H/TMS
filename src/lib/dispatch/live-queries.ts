import "server-only";
import { etaExtension } from "@/components/loads/eta-column";
import { todayIn } from "@/lib/format/datetime";
import { isHidden } from "@/lib/grid/prefs";
import type { ColumnPrefs } from "@/lib/grid/types";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { currentStopIndex } from "@/lib/loads/status-machine";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { DriverHos, LiveTruckRow, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { estimateStop, type StopEstimate } from "./eta";
import { weekRange } from "./kpis";
import { buildLiveModel, estimateStopInput, stopsByLoad, type LiveModel } from "./live-model";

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

const fix = (p: TruckPosition | null | undefined) => (p ? { lat: Number(p.lat), lng: Number(p.lng), located_at: p.located_at } : null);
const isActive = (l: LoadListRow) => (ACTIVE_STATUSES as readonly string[]).includes(l.status);

/** The estimate at the current stop of an active load; null for a closed load or one without stops. */
function estimateFor(load: LoadListRow, stops: readonly LoadStopView[], position: TruckPosition | null, hos: DriverHos | null, now: Date): StopEstimate | null {
  if (!isActive(load) || stops.length === 0) return null;
  const at = currentStopIndex(stops);
  if (at === null) return null;
  return estimateStop({ now, position: fix(position), driveRemainingMin: hos?.drive_remaining_min ?? null, stop: estimateStopInput(stops[at]) });
}

/**
 * Everything /live draws, read once per render: the room's active loads
 * (load_list in ACTIVE_STATUSES), their stops, every live truck
 * (live_truck_list) and the linehaul of the non-cancelled loads whose first
 * pickup falls in this week (Monday to Monday in the room's zone).
 */
export async function getLiveData(organizationId: string, tz: string, now: Date): Promise<LiveModel & { stopsByLoad: Record<string, LoadStopView[]> }> {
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
    rethrow("live trucks read", readAll<LiveTruckRow>((from, to) => db.from("live_truck_list").select("*").eq("organization_id", organizationId).order("truck_id").range(from, to))),
    rethrow(
      "week linehaul read",
      readAll<{ id: string; linehaul_cents: number }>((from, to) =>
        db
          .from("load_list")
          .select("id, linehaul_cents")
          .eq("organization_id", organizationId)
          .neq("status", "cancelled")
          .gte("first_pickup_at", week.gte)
          .lt("first_pickup_at", week.lt)
          .order("id")
          .range(from, to),
      ),
    ),
  ]);
  const stops = await rethrow(
    "stops read",
    stopsOf(
      db,
      organizationId,
      loads.map((l) => l.id),
    ),
  );
  const linehaulWeekCents = weekLoads.reduce((sum, l) => sum + Number(l.linehaul_cents ?? 0), 0);
  return { ...buildLiveModel({ now, loads, stops, trucks, linehaulWeekCents }), stopsByLoad: stopsByLoad(stops) };
}

/**
 * The card's live data for one load (on /live and /loads): its truck's last
 * fix, its driver's hours, the estimate at its current stop. Two small reads,
 * none for a load that is not active (delivered, cancelled, booked).
 */
export async function getLoadLiveInfo(
  organizationId: string,
  load: LoadListRow,
  stops: LoadStopView[],
  now: Date,
): Promise<{ estimate: StopEstimate | null; hos: DriverHos | null; position: TruckPosition | null }> {
  if (!isActive(load)) return { estimate: null, hos: null, position: null };
  const db = await createClient();
  const [positions, clocks] = await Promise.all([
    load.truck_id ? rethrow("position read", positionsOf(db, organizationId, [load.truck_id])) : Promise.resolve([]),
    load.driver_id ? rethrow("hours read", clocksOf(db, organizationId, [load.driver_id])) : Promise.resolve([]),
  ]);
  const position = positions[0] ?? null;
  const hos = clocks[0] ?? null;
  return { estimate: estimateFor(load, stops, position, hos, now), hos, position };
}

/**
 * Estimates for the /loads grid and its export: the active rows only, with
 * one chunked read each for their stops, their trucks' fixes and their
 * drivers' hours (not one read per row).
 */
export async function estimatesFor(organizationId: string, rows: readonly LoadListRow[], now: Date): Promise<Map<string, StopEstimate>> {
  const active = rows.filter(isActive);
  const out = new Map<string, StopEstimate>();
  if (active.length === 0) return out;
  const db = await createClient();
  const truckIds = active.flatMap((l) => (l.truck_id ? [l.truck_id] : []));
  const driverIds = active.flatMap((l) => (l.driver_id ? [l.driver_id] : []));
  const [stops, positions, clocks] = await Promise.all([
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
  ]);
  const byLoad = stopsByLoad(stops);
  const posBy = new Map(positions.map((p) => [p.truck_id, p]));
  const hosBy = new Map(clocks.map((h) => [h.driver_id, h]));
  for (const l of active) {
    const e = estimateFor(l, byLoad[l.id] ?? [], l.truck_id ? (posBy.get(l.truck_id) ?? null) : null, l.driver_id ? (hosBy.get(l.driver_id) ?? null) : null, now);
    if (e) out.set(l.id, e);
  }
  return out;
}

/**
 * The grid's estimates (/loads and its export): none, and no read, when the
 * member has hidden the ETA column; on a failed read the cells degrade to
 * "—" and the failure is logged, the list itself still renders. (/live
 * reads through getLiveData and keeps throwing: it is the screen's data.)
 */
export async function gridEstimates(organizationId: string, rows: readonly LoadListRow[], now: Date, prefs: ColumnPrefs | null): Promise<Map<string, StopEstimate>> {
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
