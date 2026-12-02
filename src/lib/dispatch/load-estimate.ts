// The one place that builds a load's ETA input (final review B-I1, B-I3).
// Every screen that rates a load goes through here: the live list, its KPIs
// and markers (buildLiveModel), the trip strip (the list's or the card's
// estimate), the load card on /live and /loads (getLoadLiveInfo) and the
// loads grid with its CSV (estimatesFor). The inputs are always:
//
//   * the load and its stops (the current stop: first without departed_at);
//   * the latest fix of THE LOAD'S truck (truck_positions by load.truck_id —
//     an archived truck keeps its stored fix);
//   * the hours of THE LOAD'S driver (driver_hos by load.driver_id) — never
//     the clock of whoever holds the truck on an equipment assignment — and
//     only while current (isHosCurrent: at most STALE_HOS_MIN minutes old);
//     otherwise the clock is unknown, exactly as for a driver without one;
//   * the other active loads of the load's truck: an assigned load that
//     waits for its truck has no estimate of its own, it is "queued" behind
//     another load of the truck (fix wave C-1). A load under way is never
//     queued: a truck can haul several at once (R-4, see queuedBehind).
//
// Pure: the clock is a parameter, and so is the distance source (road miles
// are looked up beforehand by the server query layer, road-distance.ts).

import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { currentStopIndex } from "@/lib/loads/status-machine";
import type { DriverHos, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { isLatLng, straightLineDistance, type DistanceSource } from "./distance";
import { AT_STOP_MI, displayMiles, estimateStop, isHosCurrent, legTime, type NextLeg, type StopEstimate } from "./eta";
import { isInTransit } from "./truck-load";

/** What the queue rule needs of a truck's load: its status, first pickup, last delivery window and truck. */
export type TruckMate = Pick<LoadListRow, "id" | "load_number" | "status" | "truck_id" | "first_pickup_at" | "last_delivery_at" | "last_delivery_end">;
type LoadRef = Pick<LoadListRow, "id" | "status" | "driver_id" | "truck_id"> & Partial<Pick<LoadListRow, "load_number" | "first_pickup_at">>;
type PositionRef = Pick<TruckPosition, "truck_id" | "lat" | "lng" | "located_at">;
type ClockRef = Pick<DriverHos, "driver_id" | "drive_remaining_min" | "captured_at">;

/** The ETA input's stop: the current stop's place and window (spec 10а.4). */
export function estimateStopInput(s: LoadStopView) {
  return {
    lat: s.place_lat === null ? null : Number(s.place_lat),
    lng: s.place_lng === null ? null : Number(s.place_lng),
    appointment_start: s.appointment_start,
    appointment_end: s.appointment_end,
    arrived_at: s.arrived_at,
    fcfs: s.fcfs === true,
    timezone: s.place_timezone,
  };
}

/** "Memphis, TN": a stop's place as the screens name it. */
export function stopPlace(s: Pick<LoadStopView, "place_city" | "place_state" | "place_name">): string {
  return s.place_city ? [s.place_city, s.place_state].filter(Boolean).join(", ") : s.place_name;
}

/**
 * The next leg for a truck at the current stop `stops[at]` (arrival stamped,
 * or an estimate under AT_STOP_MI): from that stop's place to the next stop
 * not yet reached. Null when the truck is not at the stop, no later stop
 * remains, or either place has no coordinates. `stops` in sequence order.
 */
export function nextLegOf(
  e: StopEstimate,
  stops: readonly LoadStopView[],
  at: number,
  driveRemainingMin: number | null,
  distance: DistanceSource = straightLineDistance,
): NextLeg | null {
  const atStop = e.state === "arrived" || (e.state === "estimated" && e.milesLeft < AT_STOP_MI);
  if (!atStop) return null;
  const next = stops.slice(at + 1).find((s) => s.arrived_at === null);
  if (!next) return null;
  const from = estimateStopInput(stops[at]);
  const to = estimateStopInput(next);
  const a = { lat: from.lat, lng: from.lng };
  const b = { lat: to.lat, lng: to.lng };
  if (!isLatLng(a) || !isLatLng(b)) return null;
  const raw = distance.miles(a, b);
  if (!Number.isFinite(raw) || raw < 0) return null;
  const { drivingMin, breaks } = legTime(raw, driveRemainingMin);
  return { stopId: next.id, place: stopPlace(next), stopType: next.stop_type, miles: displayMiles(raw), drivingMin, breaks };
}

const isActive = (l: Pick<LoadListRow, "status">) => (ACTIVE_STATUSES as readonly string[]).includes(l.status);

/**
 * The driving minutes an estimate may rely on: the load's driver's clock when
 * it is that driver's and current, else null (unknown: a full clock is assumed).
 */
export function knownDriveMin(load: Pick<LoadListRow, "driver_id">, hos: ClockRef | null | undefined, now: Date): number | null {
  if (!hos || load.driver_id === null || hos.driver_id !== load.driver_id) return null;
  if (!isHosCurrent(hos.captured_at, now)) return null;
  return hos.drive_remaining_min;
}

/** An instant as ms, or `fallback` for a missing or unreadable one. */
const ms = (iso: string | null | undefined, fallback: number) => {
  const t = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(t) ? fallback : t;
};

/** Lower load number first ("2611-00031" before "2611-00035"); the id as the last, stable key. */
const byNumber = (a: { id: string; load_number?: string | null }, b: { id: string; load_number?: string | null }) =>
  (a.load_number ?? "").localeCompare(b.load_number ?? "", "en", { numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The load this one waits behind on its truck, or null when it does not wait
 * (R-4). Never by which load was touched last:
 *   * a load under way (en_route_to_shipper … at_receiver) never waits: a
 *     truck can haul several loads at once, each keeps its own estimate;
 *   * an assigned load on a truck with loads under way waits behind the one
 *     whose last delivery window ends latest (its end, else its start; ties:
 *     the lower load number);
 *   * with none under way, the assigned load with the earliest first pickup
 *     (ties: the lower load number) is the truck's load and the others wait
 *     behind it.
 * `mates` are loads of any truck, this load among them or not; only the
 * active loads of this load's truck count.
 */
export function queuedBehind(load: LoadRef, mates: readonly TruckMate[]): TruckMate | null {
  if (load.truck_id === null || load.status !== "assigned") return null;
  const same = mates.filter((m) => m.truck_id === load.truck_id && m.id !== load.id && isActive(m));
  const underWay = same.filter((m) => isInTransit(m.status));
  if (underWay.length > 0) {
    const ends = (m: TruckMate) => ms(m.last_delivery_end ?? m.last_delivery_at, Number.NEGATIVE_INFINITY);
    return [...underWay].sort((a, b) => ends(b) - ends(a) || byNumber(a, b))[0];
  }
  const planned = same.filter((m) => m.status === "assigned");
  if (planned.length === 0) return null;
  const pickup = (m: { first_pickup_at?: string | null }) => ms(m.first_pickup_at, Number.POSITIVE_INFINITY);
  const self = { id: load.id, load_number: load.load_number, first_pickup_at: load.first_pickup_at, mate: null };
  const first = [self, ...planned.map((m) => ({ ...m, mate: m }))].sort((a, b) => pickup(a) - pickup(b) || byNumber(a, b))[0];
  return first.mate;
}

/**
 * The loads chained with this one on its truck by the queue rule
 * (queuedBehind): the load it waits behind, and the truck's assigned loads
 * that wait behind it. Planned one after another, so the card's "is also on"
 * lines leave them out (fix wave 1115, item 2); any other load of the same
 * driver, truck or trailer is still a genuine overlap. Ids, in no order.
 */
export function queueChain(load: LoadRef & TruckMate, mates: readonly TruckMate[]): string[] {
  const out = new Set<string>();
  const ahead = queuedBehind(load, mates);
  if (ahead) out.add(ahead.id);
  if (load.truck_id !== null && isActive(load)) {
    const all = [load, ...mates.filter((m) => m.id !== load.id)];
    for (const m of all) {
      if (m.id === load.id || m.truck_id !== load.truck_id || m.status !== "assigned") continue;
      if (queuedBehind({ ...m, driver_id: null }, all)?.id === load.id) out.add(m.id);
    }
  }
  return [...out];
}

/**
 * The estimate at the current stop of an active load; null for a load that is
 * not active (booked, delivered, cancelled) or has no current stop (no stops,
 * or every stop departed). `stops` are the load's own, in any order. An
 * assigned load that waits for its truck by queuedBehind among `mates` (the
 * truck's other active loads) is "queued" behind the load queuedBehind names,
 * without an estimate of its own; a load under way is never queued.
 */
export function loadEstimate(i: {
  load: LoadRef;
  stops: readonly LoadStopView[];
  position: PositionRef | null | undefined;
  hos: ClockRef | null | undefined;
  mates: readonly TruckMate[];
  now: Date;
  /** Miles to the stop (default: the straight line × 1.2; road miles from the server query layer). */
  distance?: DistanceSource;
}): StopEstimate | null {
  const { load, now } = i;
  if (!isActive(load)) return null;
  const ahead = queuedBehind(load, i.mates);
  if (ahead) return { state: "queued", risk: "unknown", afterLoadId: ahead.id, afterLoadNumber: ahead.load_number };
  const stops = i.stops.filter((s) => s.load_id === load.id).sort((a, b) => a.sequence - b.sequence);
  if (stops.length === 0) return null;
  const at = currentStopIndex(stops);
  if (at === null) return null;
  const p = i.position && load.truck_id !== null && i.position.truck_id === load.truck_id ? i.position : null;
  const clock = knownDriveMin(load, i.hos, now);
  const e = estimateStop({
    now,
    position: p ? { lat: Number(p.lat), lng: Number(p.lng), located_at: p.located_at } : null,
    driveRemainingMin: clock,
    stop: estimateStopInput(stops[at]),
    distance: i.distance,
  });
  // A truck at its current stop with stops ahead: the screens show the next
  // leg, not "0 mi"; the risk stays the current stop's (fix wave 1115, item 1).
  const next = nextLegOf(e, stops, at, clock, i.distance);
  return next && (e.state === "estimated" || e.state === "arrived") ? { ...e, next } : e;
}

/**
 * loadEstimate for many loads at once: positions keyed by truck, clocks by
 * driver (rows of other trucks or drivers are simply not looked at). The
 * queue rule (queuedBehind) sees `loads` and `mates` together (`mates`: the
 * other active loads of the same trucks, when `loads` is not all of them).
 */
export function loadEstimates(i: {
  loads: readonly (LoadRef & TruckMate)[];
  stops: readonly LoadStopView[];
  positions: readonly PositionRef[];
  clocks: readonly ClockRef[];
  mates?: readonly TruckMate[];
  now: Date;
  distance?: DistanceSource;
}): Map<string, StopEstimate | null> {
  const stopsOf = new Map<string, LoadStopView[]>();
  for (const s of i.stops) {
    const list = stopsOf.get(s.load_id);
    if (list) list.push(s);
    else stopsOf.set(s.load_id, [s]);
  }
  const posBy = new Map(i.positions.map((p) => [p.truck_id, p]));
  const hosBy = new Map(i.clocks.map((h) => [h.driver_id, h]));
  const mateById = new Map<string, TruckMate>();
  for (const m of [...i.loads, ...(i.mates ?? [])]) if (m.truck_id !== null && !mateById.has(m.id)) mateById.set(m.id, m);
  const matesBy = new Map<string, TruckMate[]>();
  for (const m of mateById.values()) {
    const list = matesBy.get(m.truck_id as string);
    if (list) list.push(m);
    else matesBy.set(m.truck_id as string, [m]);
  }
  const out = new Map<string, StopEstimate | null>();
  for (const l of i.loads) {
    out.set(
      l.id,
      loadEstimate({
        load: l,
        stops: stopsOf.get(l.id) ?? [],
        position: l.truck_id ? posBy.get(l.truck_id) : null,
        hos: l.driver_id ? hosBy.get(l.driver_id) : null,
        mates: l.truck_id ? (matesBy.get(l.truck_id) ?? []) : [],
        now: i.now,
        distance: i.distance,
      }),
    );
  }
  return out;
}
