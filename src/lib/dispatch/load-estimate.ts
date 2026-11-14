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
//     otherwise the clock is unknown, exactly as for a driver without one.
//
// Pure: the clock is a parameter.

import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { currentStopIndex } from "@/lib/loads/status-machine";
import type { DriverHos, LoadListRow, LoadStopView, TruckPosition } from "@/types/database";
import { estimateStop, isHosCurrent, type StopEstimate } from "./eta";

type LoadRef = Pick<LoadListRow, "id" | "status" | "driver_id" | "truck_id">;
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
  };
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

/**
 * The estimate at the current stop of an active load; null for a load that is
 * not active (booked, delivered, cancelled) or has no current stop (no stops,
 * or every stop departed). `stops` are the load's own, in any order.
 */
export function loadEstimate(i: { load: LoadRef; stops: readonly LoadStopView[]; position: PositionRef | null | undefined; hos: ClockRef | null | undefined; now: Date }): StopEstimate | null {
  const { load, now } = i;
  if (!isActive(load)) return null;
  const stops = i.stops.filter((s) => s.load_id === load.id).sort((a, b) => a.sequence - b.sequence);
  if (stops.length === 0) return null;
  const at = currentStopIndex(stops);
  if (at === null) return null;
  const p = i.position && load.truck_id !== null && i.position.truck_id === load.truck_id ? i.position : null;
  return estimateStop({
    now,
    position: p ? { lat: Number(p.lat), lng: Number(p.lng), located_at: p.located_at } : null,
    driveRemainingMin: knownDriveMin(load, i.hos, now),
    stop: estimateStopInput(stops[at]),
  });
}

/**
 * loadEstimate for many loads at once: positions keyed by truck, clocks by
 * driver (rows of other trucks or drivers are simply not looked at).
 */
export function loadEstimates(i: {
  loads: readonly LoadRef[];
  stops: readonly LoadStopView[];
  positions: readonly PositionRef[];
  clocks: readonly ClockRef[];
  now: Date;
}): Map<string, StopEstimate | null> {
  const stopsOf = new Map<string, LoadStopView[]>();
  for (const s of i.stops) {
    const list = stopsOf.get(s.load_id);
    if (list) list.push(s);
    else stopsOf.set(s.load_id, [s]);
  }
  const posBy = new Map(i.positions.map((p) => [p.truck_id, p]));
  const hosBy = new Map(i.clocks.map((h) => [h.driver_id, h]));
  const out = new Map<string, StopEstimate | null>();
  for (const l of i.loads) {
    out.set(
      l.id,
      loadEstimate({
        load: l,
        stops: stopsOf.get(l.id) ?? [],
        position: l.truck_id ? posBy.get(l.truck_id) : null,
        hos: l.driver_id ? hosBy.get(l.driver_id) : null,
        now: i.now,
      }),
    );
  }
  return out;
}
