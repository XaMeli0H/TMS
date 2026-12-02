// Actual miles from the truck's odometer (spec 2026-12-01, decision 359): a
// background system write after a load is delivered and in the telematics
// sweep, like the sync itself, so no audit row. A typed value
// (actual_mi_manual) is never touched.
//
// Samsara (developers.samsara.com/reference/getvehiclestatshistory, checked
// 2026-12-01): GET /fleet/vehicles/stats/history with startTime, endTime and
// types=obdOdometerMeters,gpsOdometerMeters (at most 3 types), vehicleIds
// comma-separated, cursor `after`; each type is a series of {time, value} in
// meters. No stated limit on the window: one read covers both legs.
//
// The moments: loaded is the first pickup's departure to the last delivery's
// arrival; empty is the same truck's previous delivered load's last delivery
// departure to this load's first pickup arrival. No `server-only`: it
// receives the service client (the sweep runs from the sync script too).
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACTUAL_SWEEP_DAYS, actualMiles, ODOMETER_WINDOW_MIN, odometerPair } from "@/lib/loads/actual-miles";
import { readAll } from "@/lib/supabase/paged";
import { splitTotal } from "@/lib/trips/plan";
import type { Deadline } from "./budget";
import { createDriver } from "./driver";
import { getRoomSecret, TOKEN_SECRET } from "./secret-store";
import type { TelematicsConfig, TelematicsDriver, TelematicsProvider } from "./types";

/** A load checked this recently is not asked again by the sweep. */
export const ACTUAL_RECHECK_HOURS = 6;
/**
 * The sweep asks again only while the last check was within this many hours of the delivery: a
 * few tries, not one every 6 hours for a week (each write moves updated_at, which an open form
 * of the load would then refuse as stale).
 */
export const ACTUAL_RETRY_WINDOW_HOURS = 24;
/** Loads one sweep fills at most. */
export const ACTUAL_SWEEP_LIMIT = 50;
/** Earlier delivered loads of the truck looked at for the empty leg's start. */
const PREVIOUS_CANDIDATES = 5;
/** A sweep stops starting loads with less than this left of its budget. */
const SWEEP_HEADROOM_MS = 5_000;

export type FillResult = "filled" | "skipped" | "failed";
export interface FillOptions {
  /** A driver to use instead of the room's own (tests, the sweep's cache). */
  driver?: TelematicsDriver;
  now?: () => number;
  fetch?: typeof fetch;
  deadline?: Deadline;
}

type LoadRow = {
  id: string;
  truck_id: string | null;
  loaded_mi: number | null;
  empty_mi: number | null;
  delivered_at: string | null;
  actual_mi_manual: boolean | null;
  /** 0046: the trip the load is in, or null (absent in rows read before 0046). */
  trip_id?: string | null;
};
/** A trip has at most 5 loads; this only bounds the read. */
const MAX_TRIP_LOADS = 10;
type StopRow = { load_id: string; sequence: number; stop_type: string; arrived_at: string | null; departed_at: string | null };

function ends(stops: readonly StopRow[]): { firstPickup: StopRow | null; lastDelivery: StopRow | null } {
  const sorted = [...stops].sort((a, b) => a.sequence - b.sequence);
  return { firstPickup: sorted.find((s) => s.stop_type === "pickup") ?? null, lastDelivery: [...sorted].reverse().find((s) => s.stop_type === "delivery") ?? null };
}

const shift = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();

/** The room's driver, or null when the room has no connection, no token, or a provider without odometer history. */
async function roomDriver(admin: SupabaseClient, org: string, o: FillOptions): Promise<TelematicsDriver | null> {
  if (o.driver) return o.driver;
  const { data: conn, error } = await admin.from("telematics_connections").select("provider, config").eq("organization_id", org).maybeSingle<{ provider: TelematicsProvider; config: TelematicsConfig | null }>();
  if (error) throw new Error("connection");
  if (!conn || conn.provider !== "samsara") return null;
  const token = await getRoomSecret(admin, org, TOKEN_SECRET);
  if (token === null) return null;
  return createDriver({ provider: conn.provider, config: conn.config ?? {} }, { token, fetch: o.fetch, now: () => new Date(o.now ? o.now() : Date.now()) });
}

/** The previous delivered load's last delivery departure of `truckId` before `before`, or null; the loads in `exclude` (a trip's own) never count. */
async function previousDeparture(admin: SupabaseClient, org: string, load: LoadRow, before: string, exclude: readonly string[] = []): Promise<string | null> {
  const { data, error } = await admin
    .from("loads")
    .select("id")
    .eq("organization_id", org)
    .eq("truck_id", load.truck_id)
    .neq("id", load.id)
    .not("delivered_at", "is", null)
    .lte("delivered_at", load.delivered_at ?? before)
    .order("delivered_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(PREVIOUS_CANDIDATES + exclude.length);
  if (error) throw new Error("previous");
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id).filter((id) => !exclude.includes(id)).slice(0, PREVIOUS_CANDIDATES);
  if (!ids.length) return null;
  const { data: stops, error: stopsError } = await admin
    .from("load_stops")
    .select("load_id, sequence, stop_type, arrived_at, departed_at")
    .eq("organization_id", org)
    .in("load_id", ids)
    .order("load_id", { ascending: true })
    .order("sequence", { ascending: true });
  if (stopsError) throw new Error("previous_stops");
  let best: string | null = null;
  for (const id of ids) {
    const dep = ends(((stops ?? []) as StopRow[]).filter((s) => s.load_id === id)).lastDelivery?.departed_at ?? null;
    if (dep !== null && Date.parse(dep) < Date.parse(before) && (best === null || Date.parse(dep) > Date.parse(best))) best = dep;
  }
  return best;
}

/**
 * Fills a delivered load's actual loaded and empty miles from its truck's
 * odometer. Skipped (nothing asked) for a typed value, a load without a truck,
 * a truck without a telematics vehicle id or a room without a connection;
 * every outcome but a typed value stamps actual_mi_checked_at. Writes only the
 * values it found. "failed": nothing found, or a read failed.
 */
/** Writes `patch` and the check's time on a load not typed by hand; true when the row changed. */
async function writeActual(admin: SupabaseClient, org: string, loadId: string, nowIso: string, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await admin
    .from("loads")
    .update({ ...patch, actual_mi_checked_at: nowIso })
    .eq("organization_id", org)
    .eq("id", loadId)
    .eq("actual_mi_manual", false)
    .select("id");
  return !error && Array.isArray(data) && data.length === 1;
}

const LOAD_COLUMNS = "id, truck_id, loaded_mi, empty_mi, delivered_at, actual_mi_manual, trip_id";

export async function fillActualMiles(admin: SupabaseClient, organizationId: string, loadId: string, o: FillOptions = {}): Promise<FillResult> {
  const org = organizationId;
  const nowIso = new Date(o.now ? o.now() : Date.now()).toISOString();
  const write = (patch: Record<string, unknown>) => writeActual(admin, org, loadId, nowIso, patch);

  const { data: load, error } = await admin.from("loads").select(LOAD_COLUMNS).eq("organization_id", org).eq("id", loadId).maybeSingle<LoadRow>();
  if (error) return "failed";
  if (load?.trip_id) return fillTripActualMiles(admin, org, load, nowIso, o);
  if (!load || load.actual_mi_manual === true) return "skipped";
  try {
    if (!load.truck_id) return (await write({})) ? "skipped" : "failed";
    const { data: truck, error: truckError } = await admin.from("trucks").select("external_vehicle_id").eq("organization_id", org).eq("id", load.truck_id).maybeSingle<{ external_vehicle_id: string | null }>();
    if (truckError) throw new Error("truck");
    const vehicleId = truck?.external_vehicle_id?.trim() ?? "";
    if (!vehicleId) return (await write({})) ? "skipped" : "failed";

    const { data: stops, error: stopsError } = await admin.from("load_stops").select("load_id, sequence, stop_type, arrived_at, departed_at").eq("organization_id", org).eq("load_id", loadId).order("sequence", { ascending: true });
    if (stopsError) throw new Error("stops");
    const { firstPickup, lastDelivery } = ends((stops ?? []) as StopRow[]);
    const loadedStart = firstPickup?.departed_at ?? null;
    const loadedEnd = lastDelivery?.arrived_at ?? null;
    const emptyEnd = firstPickup?.arrived_at ?? null;
    if (!loadedStart || !loadedEnd) return (await write({})) ? "skipped" : "failed";
    const emptyStart = emptyEnd ? await previousDeparture(admin, org, load, emptyEnd) : null;

    const driver = await roomDriver(admin, org, o);
    if (!driver?.getOdometerHistory) return (await write({})) ? "skipped" : "failed";
    const from = [emptyStart, loadedStart].filter((t): t is string => t !== null).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const readings = await driver.getOdometerHistory({ vehicleId, start: shift(from, -ODOMETER_WINDOW_MIN), end: shift(loadedEnd, ODOMETER_WINDOW_MIN), deadline: o.deadline });

    const [ls, le] = odometerPair(readings, loadedStart, loadedEnd);
    const [es, ee] = odometerPair(readings, emptyStart, emptyEnd);
    const found = actualMiles({ loadedStart: ls, loadedEnd: le, emptyStart: es, emptyEnd: ee, plannedLoaded: load.loaded_mi, plannedEmpty: load.empty_mi });
    const patch: Record<string, number> = {};
    if (found.actual_loaded_mi !== null) patch.actual_loaded_mi = found.actual_loaded_mi;
    if (found.actual_empty_mi !== null) patch.actual_empty_mi = found.actual_empty_mi;
    const ok = await write(patch);
    return ok && Object.keys(patch).length > 0 ? "filled" : "failed";
  } catch {
    await write({}).catch(() => false);
    return "failed";
  }
}

const sumOrNull = (xs: readonly (number | null)[]) => (xs.some((x) => x === null) ? null : Math.round(xs.reduce<number>((a, x) => a + (x as number), 0) * 10) / 10);

/**
 * A trip's actual miles (0046): one odometer read over the whole chain once
 * its last load is delivered (the first pickup's departure, or the empty
 * leg's start, to the last delivery's arrival), split in the planned shares'
 * proportion. Loads driven by different trucks are only stamped: one truck's
 * odometer does not tell the chain's miles. Until then only `load`'s check is stamped. A typed load keeps
 * its value; its share of the split is simply not written.
 */
async function fillTripActualMiles(admin: SupabaseClient, org: string, load: LoadRow, nowIso: string, o: FillOptions): Promise<FillResult> {
  const { data, error } = await admin.from("loads").select(LOAD_COLUMNS).eq("organization_id", org).eq("trip_id", load.trip_id!).is("cancelled_at", null).is("archived_at", null).order("id", { ascending: true }).limit(MAX_TRIP_LOADS);
  if (error) return "failed";
  const loads = (data ?? []) as LoadRow[];
  const self = async (): Promise<FillResult> => (load.actual_mi_manual === true ? "skipped" : (await writeActual(admin, org, load.id, nowIso, {})) ? "skipped" : "failed");
  if (loads.some((l) => l.delivered_at === null)) return self();
  const auto = loads.filter((l) => l.actual_mi_manual !== true);
  if (auto.length === 0) return "skipped";
  const stampAll = async () => {
    for (const l of auto) await writeActual(admin, org, l.id, nowIso, {}).catch(() => false);
  };
  if (loads.some((l) => l.truck_id !== load.truck_id)) {
    await stampAll();
    return "skipped";
  }
  try {
    const truckId = load.truck_id;
    const { data: truck, error: truckError } = truckId ? await admin.from("trucks").select("external_vehicle_id").eq("organization_id", org).eq("id", truckId).maybeSingle<{ external_vehicle_id: string | null }>() : { data: null, error: null };
    if (truckError) throw new Error("truck");
    const vehicleId = truck?.external_vehicle_id?.trim() ?? "";
    const ids = loads.map((l) => l.id);
    const { data: stops, error: stopsError } = await admin.from("load_stops").select("load_id, sequence, stop_type, arrived_at, departed_at").eq("organization_id", org).in("load_id", ids).order("load_id", { ascending: true }).order("sequence", { ascending: true });
    if (stopsError) throw new Error("stops");
    const rows = (stops ?? []) as StopRow[];
    const at = (iso: string | null) => (iso === null ? Number.NaN : Date.parse(iso));
    // The chain's first pickup is the one arrived at first; its end, the delivery arrived at last.
    const first = rows.filter((s) => s.stop_type === "pickup" && s.arrived_at !== null).sort((a, b) => at(a.arrived_at) - at(b.arrived_at))[0] ?? null;
    const deliveries = rows.filter((s) => s.stop_type === "delivery");
    const loadedEnd = deliveries.length && deliveries.every((s) => s.arrived_at !== null) ? deliveries.map((s) => s.arrived_at!).sort((a, b) => at(b) - at(a))[0] : null;
    const loadedStart = first?.departed_at ?? null;
    const emptyEnd = first?.arrived_at ?? null;
    const driver = vehicleId && loadedStart && loadedEnd ? await roomDriver(admin, org, o) : null;
    if (!driver?.getOdometerHistory || !loadedStart || !loadedEnd) {
      await stampAll();
      return "skipped";
    }
    const last = loads.map((l) => l.delivered_at!).sort((a, b) => at(b) - at(a))[0];
    const emptyStart = emptyEnd ? await previousDeparture(admin, org, { ...load, delivered_at: last }, emptyEnd, ids) : null;
    const from = [emptyStart, loadedStart].filter((t): t is string => t !== null).sort((a, b) => at(a) - at(b))[0];
    const readings = await driver.getOdometerHistory({ vehicleId, start: shift(from, -ODOMETER_WINDOW_MIN), end: shift(loadedEnd, ODOMETER_WINDOW_MIN), deadline: o.deadline });
    const [ls, le] = odometerPair(readings, loadedStart, loadedEnd);
    const [es, ee] = odometerPair(readings, emptyStart, emptyEnd);
    const found = actualMiles({ loadedStart: ls, loadedEnd: le, emptyStart: es, emptyEnd: ee, plannedLoaded: sumOrNull(loads.map((l) => l.loaded_mi)), plannedEmpty: sumOrNull(loads.map((l) => l.empty_mi)) });
    const share = (total: number | null, planned: (l: LoadRow) => number | null) => (total === null ? null : splitTotal(total, new Map(loads.map((l) => [l.id, Number(planned(l) ?? 0)]))));
    const loaded = share(found.actual_loaded_mi, (l) => l.loaded_mi);
    const empty = share(found.actual_empty_mi, (l) => l.empty_mi);
    let filled = false;
    for (const l of auto) {
      const patch: Record<string, number> = {};
      if (loaded) patch.actual_loaded_mi = loaded.get(l.id)!;
      if (empty) patch.actual_empty_mi = empty.get(l.id)!;
      if ((await writeActual(admin, org, l.id, nowIso, patch)) && Object.keys(patch).length > 0) filled = true;
    }
    return filled ? "filled" : "failed";
  } catch {
    await stampAll();
    return "failed";
  }
}

type DueRow = { id: string; delivered_at: string; actual_loaded_mi: number | null; actual_empty_mi: number | null; actual_mi_checked_at: string | null };

/**
 * The late sweep, room by room (the rooms runSweep syncs; each read bound to
 * its room): live loads delivered within ACTUAL_SWEEP_DAYS, not typed, with a
 * value still missing, never checked, or last checked over ACTUAL_RECHECK_HOURS
 * ago but within ACTUAL_RETRY_WINDOW_HOURS of the delivery; at most
 * ACTUAL_SWEEP_LIMIT in all, newest delivery first. Returns how many were filled.
 */
export async function fillRecentActualMiles(admin: SupabaseClient, rooms: readonly string[], o: FillOptions = {}): Promise<number> {
  const now = o.now ? o.now() : Date.now();
  const since = new Date(now - ACTUAL_SWEEP_DAYS * 86_400_000).toISOString();
  const recheck = now - ACTUAL_RECHECK_HOURS * 3_600_000;
  let left = ACTUAL_SWEEP_LIMIT;
  let filled = 0;
  for (const org of rooms) {
    if (left <= 0) break;
    const rows = await readAll<DueRow>((from, to) =>
      admin
        .from("loads")
        .select("id, delivered_at, actual_loaded_mi, actual_empty_mi, actual_mi_checked_at")
        .eq("organization_id", org)
        .gte("delivered_at", since)
        .eq("actual_mi_manual", false)
        .is("cancelled_at", null)
        .is("archived_at", null)
        .order("delivered_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
    );
    const due = rows.filter((r) => (r.actual_loaded_mi === null || r.actual_empty_mi === null) && (r.actual_mi_checked_at === null || (Date.parse(r.actual_mi_checked_at) < recheck && Date.parse(r.actual_mi_checked_at) < Date.parse(r.delivered_at) + ACTUAL_RETRY_WINDOW_HOURS * 3_600_000))).slice(0, left);
    for (const r of due) {
      if (o.deadline && o.deadline.remainingMs() < SWEEP_HEADROOM_MS) return filled;
      left--;
      if ((await fillActualMiles(admin, org, r.id, o)) === "filled") filled++;
    }
  }
  return filled;
}
