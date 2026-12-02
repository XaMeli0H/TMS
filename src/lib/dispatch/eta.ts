// ETA, time buffer and risk at a load's current stop (spec 5.8, 10а.4–5).
// Pure: the current time is a parameter, all arithmetic is on UTC instants,
// time zones matter only when the result is displayed (trip.ts).
//
// Not modelled in this phase: the 14-hour shift, the 70-hour cycle, the
// 30-minute break, traffic, fuel and the time spent at earlier stops. The
// result is an estimate and every screen says so.

import { stopDeadline } from "@/lib/loads/fcfs";
import { isLatLng, straightLineDistance, type DistanceSource } from "./distance";

export const AVG_SPEED_MPH = 55;
/** The 11-hour driving limit, in minutes. */
export const DRIVE_LIMIT_MIN = 660;
/** The 10-hour off-duty break that resets the driving clock, in minutes. */
export const BREAK_MIN = 600;
/** Buffer under this many minutes (window still open) is "at risk". */
export const AT_RISK_MIN = 60;
/** A position older than this many minutes gives no ETA. */
export const STALE_POSITION_MIN = 30;
/** A fix more than this many minutes ahead of now is a broken clock, not a fresh fix. */
export const FUTURE_FIX_TOLERANCE_MIN = 5;
/**
 * A driver's hours-of-service clock captured more than this many minutes ago
 * is unknown: every estimate treats it like a driver without a clock (a full
 * clock assumed, "assumed hours"); the hours tiles still show it with its age.
 * Exactly this old is still known; one millisecond older is not. (Positions
 * age by whole minutes instead — STALE_POSITION_MIN, stale from 31:00 — so a
 * fix can count up to 59 s longer than a clock; kept as is on purpose.)
 */
export const STALE_HOS_MIN = 30;

/**
 * A truck this close to its current stop (miles left as shown, to a tenth) is at it,
 * arrival stamped or not: the screens then show the next leg instead of
 * "0 mi" (fix wave 1115, item 1). Risk stays judged at the current stop.
 */
export const AT_STOP_MI = 0.5;

export type Risk = "late" | "at_risk" | "on_time" | "unknown";

/**
 * The leg after the current stop, for a truck already at that stop with
 * stops still ahead: miles from the current stop's place to the next stop not
 * yet reached, the driving minutes and 10-hour breaks they take on the
 * driver's clock. Display only: risk is never judged on it.
 */
export interface NextLeg {
  stopId: string;
  /** "El Paso, TX". */
  place: string;
  stopType: "pickup" | "delivery";
  miles: number;
  drivingMin: number;
  breaks: number;
}

/**
 * Plain data in. `position` is the truck's latest fix (the telematics seam's
 * `TelematicsPosition` or a `truck_positions` row mapped to these three
 * fields); `driveRemainingMin` is `TelematicsHosClock.driveRemainingMin`
 * (null when the driver has no clock); `stop` is the current stop (first
 * without `departed_at`, spec 10а.4) with its place's coordinates.
 */
export interface EstimateInput {
  now: Date;
  position: { lat: number; lng: number; located_at: string } | null;
  driveRemainingMin: number | null;
  stop: {
    lat: number | null;
    lng: number | null;
    appointment_start: string;
    appointment_end: string | null;
    arrived_at: string | null;
    /** FCFS (0046) with its place's zone: without a close time the window ends with the opening's local day. */
    fcfs?: boolean;
    timezone?: string;
  };
  distance?: DistanceSource;
}

export type StopEstimate =
  | {
      state: "estimated";
      risk: Risk;
      milesLeft: number;
      drivingMin: number;
      breaks: number;
      eta: string;
      windowEnd: string;
      bufferMin: number;
      clockKnown: boolean;
      /** Whole minutes since the fix (0 for a fix up to 5 minutes ahead of now). */
      positionAgeMin: number;
      /** Set when the truck is at the current stop (under AT_STOP_MI) and a later stop remains. */
      next?: NextLeg;
    }
  | { state: "arrived"; risk: "on_time"; next?: NextLeg }
  | { state: "no_position" | "no_coordinates"; risk: "late" | "unknown"; windowEnd: string }
  | { state: "stale_position"; risk: "late" | "unknown"; ageMin: number; windowEnd: string }
  /**
   * The load is not its truck's load (truck-load.ts): the truck is hauling or
   * is planned for `afterLoadNumber` first, so this load has no estimate of
   * its own. Never on time, at risk or late (fix wave C-1).
   */
  | { state: "queued"; risk: "unknown"; afterLoadId: string; afterLoadNumber: string };

const MINUTE_MS = 60_000;

function instant(iso: string, what: string): number {
  const t = typeof iso === "string" ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(t)) throw new RangeError(`Invalid ${what}: ${JSON.stringify(iso)}`);
  return t;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
/** Whole minutes, rounded up; the epsilon keeps float noise (180.0000000001) from adding a minute. */
const ceilMin = (x: number) => Math.max(0, Math.ceil(x - 1e-9));

/**
 * Driving minutes (rounded up) and the 10-hour breaks the 11-hour clock forces
 * for `rawMiles` at AVG_SPEED_MPH. `driveRemainingMin` null: unknown, a full
 * clock is assumed; negative (over the limit): a break before any driving.
 */
export function legTime(rawMiles: number, driveRemainingMin: number | null): { drivingMin: number; breaks: number; clockKnown: boolean } {
  const drivingMin = ceilMin((rawMiles * 60) / AVG_SPEED_MPH);
  const clockKnown = typeof driveRemainingMin === "number" && Number.isFinite(driveRemainingMin);
  const clock = clockKnown ? Math.max(0, driveRemainingMin as number) : DRIVE_LIMIT_MIN;
  const breaks = drivingMin <= clock ? 0 : Math.ceil((drivingMin - clock) / DRIVE_LIMIT_MIN);
  return { drivingMin, breaks, clockKnown };
}

/** Miles rounded to a tenth for display; -0 becomes 0. */
export const displayMiles = (raw: number) => round1(raw) + 0;

/**
 * Estimate arrival at the current stop. The algorithm of the Phase 3 plan,
 * Task 7, with the review-round-1 rulings: rounding only ever pessimistic
 * (driving minutes and ETA rounded up, buffer floored), positionAgeMin in the
 * estimate, a fix more than 5 minutes in the future or at exactly 0,0 is no
 * usable position.
 */
export function estimateStop(i: EstimateInput): StopEstimate {
  const { stop } = i;
  if (stop.arrived_at) return { state: "arrived", risk: "on_time" };

  const now = i.now instanceof Date ? i.now.getTime() : Number.NaN;
  if (Number.isNaN(now)) throw new RangeError(`Invalid now: ${JSON.stringify(String(i.now))}`);
  const windowEndMs =
    stop.appointment_end != null
      ? instant(stop.appointment_end, "appointment_end")
      : stop.fcfs && stop.timezone
        ? instant(stopDeadline(stop.appointment_start, null, stop.timezone, true), "appointment_start")
        : instant(stop.appointment_start, "appointment_start");
  const windowEnd = new Date(windowEndMs).toISOString();

  // Spec 10а.5: the window closed and there is no arrival → late, whatever the data.
  const closed = windowEndMs <= now;
  const noDataRisk = closed ? "late" : "unknown";

  if (!isLatLng({ lat: stop.lat, lng: stop.lng })) return { state: "no_coordinates", risk: noDataRisk, windowEnd };
  const target = { lat: stop.lat as number, lng: stop.lng as number };

  // A fix without a readable time or real coordinates is no fix at all; 0,0
  // is a device without a GPS lock; a fix far in the future is a broken clock.
  const p = i.position;
  const locatedAt = p ? Date.parse(p.located_at) : Number.NaN;
  if (!p || Number.isNaN(locatedAt) || !isLatLng(p) || (p.lat === 0 && p.lng === 0) || locatedAt - now > FUTURE_FIX_TOLERANCE_MIN * MINUTE_MS) {
    return { state: "no_position", risk: noDataRisk, windowEnd };
  }

  const ageMin = Math.max(0, Math.floor((now - locatedAt) / MINUTE_MS));
  if (ageMin > STALE_POSITION_MIN) return { state: "stale_position", risk: noDataRisk, ageMin, windowEnd };

  const raw = (i.distance ?? straightLineDistance).miles({ lat: p.lat, lng: p.lng }, target);
  if (!Number.isFinite(raw) || raw < 0) throw new RangeError(`Distance source returned ${String(raw)} miles`);
  const milesLeft = displayMiles(raw);
  // An estimate may err only on the pessimistic side: driving minutes from the
  // unrounded miles, rounded up; the ETA from the exact now, rounded up to the
  // minute; the buffer floored.
  const { drivingMin, breaks, clockKnown } = legTime(raw, i.driveRemainingMin);

  const etaMs = Math.ceil((now + (drivingMin + breaks * BREAK_MIN) * MINUTE_MS) / MINUTE_MS) * MINUTE_MS;
  const bufferMin = Math.floor((windowEndMs - etaMs) / MINUTE_MS);
  const risk: Risk = closed ? "late" : bufferMin < AT_RISK_MIN ? "at_risk" : "on_time";

  return { state: "estimated", risk, milesLeft, drivingMin, breaks, eta: new Date(etaMs).toISOString(), windowEnd, bufferMin, clockKnown, positionAgeMin: ageMin };
}

/**
 * Whether a clock captured at `capturedAt` may be used as known at `now`: a
 * readable time, at most STALE_HOS_MIN minutes old and at most
 * FUTURE_FIX_TOLERANCE_MIN minutes ahead (a later one is a broken clock).
 */
export function isHosCurrent(capturedAt: string | null | undefined, now: Date): boolean {
  const t = typeof capturedAt === "string" ? Date.parse(capturedAt) : Number.NaN;
  const n = now instanceof Date ? now.getTime() : Number.NaN;
  if (Number.isNaN(t) || Number.isNaN(n)) return false;
  return n - t <= STALE_HOS_MIN * MINUTE_MS && t - n <= FUTURE_FIX_TOLERANCE_MIN * MINUTE_MS;
}

/**
 * Spec 10а.5, mirrors `live_truck_list.is_free`: status `active`, an open
 * driver assignment (`driver_id`), no load in `assigned` … `at_receiver`
 * (`active_load_id`).
 */
export function isFreeTruck(t: { truck_status: string; driver_id: string | null; active_load_id: string | null }): boolean {
  return t.truck_status === "active" && t.driver_id != null && t.active_load_id == null;
}
