// Late risk for one stop (spec B "Late risk", decision 432). Pure: the current
// time, the truck position and Apple's road time are parameters; the caller
// (the sweep) fetches the road time only when `needsEtaCall` says so.
import { greatCircleMiles, isLatLng, ROAD_FACTOR, type LatLng } from "@/lib/dispatch/distance";
import { formatTime } from "@/lib/format/datetime";
import { stopDeadline } from "@/lib/loads/fcfs";

/** Only windows that close within this many hours are checked. */
export const LATE_WINDOW_H = 12;
/** Late when the truck gets there after the close minus this many minutes. */
export const LATE_MARGIN_MIN = 30;
/** A truck position this many minutes old or less is fresh. */
export const FRESH_POSITION_MIN = 15;
/** Apple is asked at most once per stop in this many minutes. */
export const ETA_CALL_EVERY_MIN = 10;
/** Without a position, a pickup whose load is not dispatched this many hours before the window opens is late. */
export const DISPATCH_LEAD_H = 2;

// Straight-line bounds that make Apple's answer unnecessary (my call, to save calls):
// even straight there at 65 mph is late; or a 1.5× road detour at 45 mph still leaves 2 hours.
const BEST_MPH = 65;
const WORST_DETOUR = 1.5;
const WORST_MPH = 45;
const PLAIN_SPARE_MIN = 120;

const MIN = 60_000;
const HOUR = 60 * MIN;

export type EtaStop = {
  type: "pickup" | "delivery";
  appointment_start: string;
  appointment_end: string | null;
  fcfs: boolean;
  tz: string;
  lat: number | null;
  lng: number | null;
  /** The load is not yet on its way (booked or assigned). */
  notDispatched?: boolean;
};

export type TruckPosition = { lat: number; lng: number; recorded_at: string };

export type LateRisk = { late: boolean; how: "eta" | "time"; text: string };

/** The last moment that still counts as on time: the close minus the margin. */
function latestOnTime(stop: EtaStop): number {
  return Date.parse(stopDeadline(stop.appointment_start, stop.appointment_end, stop.tz, stop.fcfs)) - LATE_MARGIN_MIN * MIN;
}

export function isFreshPosition(p: TruckPosition | null, now: Date): p is TruckPosition {
  if (p === null || !isLatLng(p)) return false;
  const age = now.getTime() - Date.parse(p.recorded_at);
  return Number.isFinite(age) && age <= FRESH_POSITION_MIN * MIN && age >= -5 * MIN;
}

function stopPoint(stop: EtaStop): LatLng | null {
  return stop.lat !== null && stop.lng !== null && isLatLng({ lat: stop.lat, lng: stop.lng }) ? { lat: stop.lat, lng: stop.lng } : null;
}

/** "late" or "on_time" when the straight line alone decides it; null when only the road time can. */
function straightLine(stop: EtaStop, p: TruckPosition, now: Date): { verdict: "late" | "on_time" | null; bestAt: number } {
  const to = stopPoint(stop);
  if (to === null) return { verdict: null, bestAt: now.getTime() };
  const miles = greatCircleMiles(p, to);
  const bestAt = now.getTime() + (miles / BEST_MPH) * HOUR;
  const worstAt = now.getTime() + ((miles * ROAD_FACTOR * WORST_DETOUR) / WORST_MPH) * HOUR;
  const limit = latestOnTime(stop);
  if (bestAt > limit) return { verdict: "late", bestAt };
  if (worstAt + PLAIN_SPARE_MIN * MIN <= limit) return { verdict: "on_time", bestAt };
  return { verdict: null, bestAt };
}

/**
 * Is the truck at risk of missing this stop? With a fresh position: Apple's road
 * time when there is one, else the straight line when it decides. Otherwise the
 * time rule: an appointment that opened, an FCFS stop near its close, or a pickup
 * not dispatched 2 hours before it opens. The text says which way it was found.
 */
export function lateRisk(stop: EtaStop, position: TruckPosition | null, eta: { seconds: number } | null, now: Date): LateRisk {
  const limit = latestOnTime(stop);
  if (isFreshPosition(position, now)) {
    if (eta !== null && Number.isFinite(eta.seconds) && eta.seconds >= 0) {
      const at = now.getTime() + eta.seconds * 1000;
      return { late: at > limit, how: "eta", text: `ETA ${formatTime(new Date(at).toISOString(), stop.tz)} by road` };
    }
    const line = straightLine(stop, position, now);
    if (line.verdict === "late") return { late: true, how: "eta", text: `ETA ${formatTime(new Date(line.bestAt).toISOString(), stop.tz)} at best` };
    if (line.verdict === "on_time") return { late: false, how: "eta", text: "on time by distance" };
  }
  const t = now.getTime();
  const opens = Date.parse(stop.appointment_start);
  const late = stop.fcfs
    ? t >= limit
    : t >= opens || (stop.type === "pickup" && stop.notDispatched === true && t >= opens - DISPATCH_LEAD_H * HOUR);
  return { late, how: "time", text: isFreshPosition(position, now) ? "no road ETA" : "no truck position" };
}

/** Ask Apple for the road time? Fresh position, stop coordinates, close within 12 hours, 10 minutes since the last call, and the straight line does not decide it. */
export function needsEtaCall(stop: EtaStop, position: TruckPosition | null, lastCallAt: string | null, now: Date): boolean {
  if (!isFreshPosition(position, now) || stopPoint(stop) === null) return false;
  const deadline = Date.parse(stopDeadline(stop.appointment_start, stop.appointment_end, stop.tz, stop.fcfs));
  if (deadline - now.getTime() > LATE_WINDOW_H * HOUR) return false;
  if (lastCallAt !== null && now.getTime() - Date.parse(lastCallAt) < ETA_CALL_EVERY_MIN * MIN) return false;
  return straightLine(stop, position, now).verdict === null;
}
