// The simulator driver: stands in for a GPS provider (the demo room, the
// tests). Given the room's trucks, drivers, trailers and active loads it
// computes, deterministically from `now`, where each truck is, what each
// driver's hours-of-service clock shows, each truck's fuel and engine state,
// where each trailer is (riding with its truck, else standing in a demo yard)
// and each truck's last road-camera still (a marker link the still route
// answers with a fictional picture). Pure: no database, no network, no clock
// of its own (time comes only from the `now` argument; the driver reads its
// clock once per run).
//
// The motion model agrees with the ETA module (src/lib/dispatch/eta.ts):
// 55 mph, great circle × 1.2, an 11-hour driving limit then a 10-hour break.
// Telematics never stamps arrival: a truck that reaches its stop parks there.

import { EARTH_RADIUS_MI, greatCircleMiles, isLatLng, ROAD_FACTOR, type LatLng } from "@/lib/dispatch/distance";
import { compareTruckLoads, isInTransit, isTruckLoadCandidate } from "@/lib/dispatch/truck-load";
import { SIM_STILL_URL } from "./types";
import type { TelematicsCameraStill, TelematicsDriver, TelematicsHosClock, TelematicsPosition, TelematicsTrailer, TelematicsTrailerPosition, TelematicsVehicle, TelematicsVitals, DutyStatus, EngineState } from "./types";

import type { LoadStatus } from "@/types/database";

export type { LoadStatus } from "@/types/database";

export const SIM_SPEED_MPH = 55;
export const SIM_DRIVE_MIN = 660;
export const SIM_BREAK_MIN = 600;
export const SIM_SHIFT_MIN = 840;
export const SIM_CYCLE_MIN = 4200;

const SIM_DAY_MIN = SIM_DRIVE_MIN + SIM_BREAK_MIN; // 1260
const ODOMETER_BASE_MI = 200_000;
const ODOMETER_SPREAD_MI = 100_000;
const CYCLE_USED_BASE_MIN = 1200;
const CYCLE_USED_SPREAD_MIN = 1200;
const MINUTE_MS = 60_000;
/** Road miles on one tank: fuel falls from 100 to 5 percent over this many miles, then the truck refuels. */
const TANK_RANGE_MI = 600;
const FUEL_FULL = 100;
const FUEL_LOW = 5;

export interface SimStop {
  lat: number | null;
  lng: number | null;
  /** The place's "City, ST": the label of a truck parked there (R-2). Absent or null: none. */
  label?: string | null;
  arrived_at: string | null;
  departed_at: string | null;
}

export interface SimLoad {
  /** The load id: the last tie-break of the truck-load rule (src/lib/dispatch/truck-load.ts). The loader always fills it. */
  id?: string;
  truckId: string;
  driverId: string;
  status: LoadStatus;
  /** occurred_at of the event to en_route_to_shipper. */
  startedAt: string | null;
  /** appointment_start of the first pickup stop: the truck-load rule's second key. The loader always fills it. */
  firstPickupAt?: string | null;
  /**
   * The load's stored miles (loaded_mi + empty_mi, a missing one as 0): what
   * odometerBaseMi gains when the load is delivered. The odometer counts at
   * most this much for the load, so delivery never takes miles back.
   * Absent: no cap (hand-built worlds).
   */
  odometerMi?: number | null;
  stops: SimStop[];
}

export interface SimWorld {
  trucks: { id: string; unit_number: string; vin: string | null }[];
  drivers: { id: string; driver_number: string; name: string; truckId: string | null }[];
  loads: SimLoad[];
  /** truckId → last delivery place of its latest delivered load ("City, ST" in `label`). */
  lastDrops: Record<string, { lat: number; lng: number; label?: string | null }>;
  /** truckId → miles accumulated on earlier loads (absent, non-finite or negative → 0). */
  odometerBaseMi?: Record<string, number>;
  /**
   * The room's live trailers; holderTruckId is the truck of the driver holding the trailer
   * (the driver's open trailer assignment, then that driver's open truck assignment).
   * Absent: no trailers (hand-built worlds).
   */
  trailers?: { id: string; unit_number: string; status: string; holderTruckId: string | null }[];
}

/** Where trailers that are not with a truck stand: a fictional demo yard. */
export const SIM_YARD = { lat: 41.525, lng: -88.0817, label: "Joliet, IL" };
/** A trailer's fix trails its truck's by this much. */
const TRAILER_LAG_MS = 30_000;

const MOVING: ReadonlySet<LoadStatus> = new Set(["en_route_to_shipper", "en_route_to_receiver"]);

/** Driving minutes after `elapsedMin` minutes on the road: 11 hours on, 10 off. */
export function simDrivingMinutes(elapsedMin: number): number {
  if (!Number.isFinite(elapsedMin) || elapsedMin <= 0) return 0;
  return Math.floor(elapsedMin / SIM_DAY_MIN) * SIM_DRIVE_MIN + Math.min(elapsedMin % SIM_DAY_MIN, SIM_DRIVE_MIN);
}

/** A simulated still is a deterministic 5..120 minutes old per truck; its link (SIM_STILL_URL) lasts an hour. */
const STILL_AGE_MIN_FROM = 5;
const STILL_AGE_MIN_TO = 120;
const STILL_LINK_MS = 60 * 60_000;

/** FNV-1a 32-bit: a stable spread per id. */
function hash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** The point `miles` behind `from`, against `headingDeg` (spherical, the formula of the card's pairing rule). */
function carryBack(from: LatLng, headingDeg: number, miles: number): LatLng {
  const d = miles / EARTH_RADIUS_MI;
  const th = rad((headingDeg + 180) % 360);
  const la = rad(from.lat);
  const lat = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(th));
  const lng = rad(from.lng) + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
  return { lat: (lat * 180) / Math.PI, lng: (lng * 180) / Math.PI };
}

/** Initial great-circle bearing, whole degrees 0..359. */
function bearingDeg(a: LatLng, b: LatLng): number {
  const dLng = rad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLng);
  const deg = Math.round((Math.atan2(y, x) * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}

/** A place with coordinates, and its label when it has one. */
type Spot = LatLng & { label: string | null };

function point(p: { lat: number | null; lng: number | null; label?: string | null } | undefined): Spot | null {
  const label = typeof p?.label === "string" && p.label.trim() !== "" ? p.label.trim() : null;
  if (!p || !isLatLng(p)) return null;
  return { lat: p.lat as number, lng: p.lng as number, label };
}

/** What one truck is doing at `now`. */
interface TruckState {
  at: LatLng | null;
  /** The place the truck is parked at ("Chicago, IL"); null while driving or without one. */
  label: string | null;
  speedMph: number;
  headingDeg: number | null;
  /** Road miles driven on the active load so far: completed legs plus the current one. */
  loadMiles: number;
  duty: DutyStatus;
  driveMin: number;
  shiftMin: number;
}

/** The current leg's part of a truck's state; completed legs are added by the caller. */
type LegState = Omit<TruckState, "loadMiles"> & { legMiles: number };

function parked(at: Spot | null, duty: "on_duty" | "off_duty", legMiles = 0): LegState {
  const spot = at ? { lat: at.lat, lng: at.lng } : null;
  return { at: spot, label: at?.label ?? null, speedMph: 0, headingDeg: null, legMiles, duty, driveMin: SIM_DRIVE_MIN, shiftMin: SIM_SHIFT_MIN };
}

/** Road miles of a leg; 0 when either end lacks coordinates. */
function legRoadMiles(a: LatLng | null, b: LatLng | null): number {
  return a && b ? greatCircleMiles(a, b) * ROAD_FACTOR : 0;
}

/**
 * Road miles of the legs into stops 0..lastIdx (inclusive): the empty leg from
 * the last drop to the first stop (only when there is a last drop), then stop
 * to stop.
 */
function legsInto(load: SimLoad, lastDrop: Spot | null, lastIdx: number): number {
  let miles = 0;
  for (let i = 0; i <= lastIdx && i < load.stops.length; i++) {
    const from = i === 0 ? lastDrop : point(load.stops[i - 1]);
    miles += legRoadMiles(from, point(load.stops[i]));
  }
  return miles;
}

function moving(load: SimLoad, currentIdx: number, lastDrop: Spot | null, nowMs: number): LegState {
  const dest = point(load.stops[currentIdx]);
  const prev = currentIdx > 0 ? load.stops[currentIdx - 1] : null;
  const origin = prev ? point(prev) : (lastDrop ?? point(load.stops[0]));
  const startIso = prev ? prev.departed_at : load.startedAt;
  if (!dest || !origin) return parked(null, "off_duty");

  const startMs = startIso ? Date.parse(startIso) : Number.NaN;
  // No usable start, or a start still ahead: waiting at the origin.
  if (Number.isNaN(startMs) || startMs > nowMs) return parked(origin, "off_duty");

  const legMiles = legRoadMiles(origin, dest);
  if (legMiles === 0) return parked(dest, "on_duty");

  // The simulated world moves in whole-minute ticks, so position, speed, duty
  // and the (whole-minute) clocks always describe the same instant: the drive
  // clock reaches 0 exactly when the truck stops for its break.
  const elapsed = Math.floor((nowMs - startMs) / MINUTE_MS);
  const drivenMin = simDrivingMinutes(elapsed);
  const fraction = Math.min(1, (SIM_SPEED_MPH * drivenMin) / 60 / legMiles);
  if (fraction >= 1) return parked(dest, "on_duty", legMiles);

  const at = {
    lat: origin.lat + (dest.lat - origin.lat) * fraction,
    lng: origin.lng + (dest.lng - origin.lng) * fraction,
  };
  const phase = elapsed % SIM_DAY_MIN;
  const driving = phase < SIM_DRIVE_MIN;
  return {
    at,
    label: null,
    speedMph: driving ? SIM_SPEED_MPH : 0,
    headingDeg: driving ? bearingDeg(origin, dest) : null,
    legMiles: (SIM_SPEED_MPH * drivenMin) / 60,
    duty: driving ? "driving" : "sleeper_berth",
    driveMin: driving ? SIM_DRIVE_MIN - phase : 0,
    shiftMin: driving ? Math.max(0, SIM_SHIFT_MIN - phase) : 0,
  };
}

function truckState(load: SimLoad | undefined, lastDrop: Spot | null, nowMs: number): TruckState {
  const done = (s: LegState, before: number): TruckState => {
    const { legMiles, ...rest } = s;
    return { ...rest, loadMiles: before + legMiles };
  };
  if (!load || load.stops.length === 0) return done(parked(lastDrop, "off_duty"), 0);
  // Current stop: first without departed_at; when all have departed, the last.
  const found = load.stops.findIndex((s) => !s.departed_at);
  const currentIdx = found === -1 ? load.stops.length - 1 : found;

  // En route: the legs into earlier stops are complete, the current one counts its driven part.
  if (MOVING.has(load.status)) return done(moving(load, currentIdx, lastDrop, nowMs), legsInto(load, lastDrop, currentIdx - 1));
  // Assigned: nothing driven on this load yet.
  if (load.status === "assigned") return done(parked(lastDrop ?? point(load.stops[0]), "off_duty"), 0);
  // at_shipper, loaded, at_receiver: at the current stop, its leg complete.
  return done(parked(point(load.stops[currentIdx]), "on_duty"), legsInto(load, lastDrop, currentIdx));
}

/** Miles on earlier loads: a finite, non-negative number, else 0. */
function odometerBase(world: SimWorld, truckId: string): number {
  const v = world.odometerBaseMi?.[truckId];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

/**
 * The current load's part of the odometer: the miles driven on it, at most its
 * stored miles (SimLoad.odometerMi), which the world's base gains when it is
 * delivered — so the odometer never goes back at delivery (it may step up when
 * the stored miles exceed the simulated ones).
 */
function odometerLoadMiles(loadMiles: number, load: SimLoad | undefined): number {
  const cap = load?.odometerMi;
  return typeof cap === "number" && Number.isFinite(cap) && cap >= 0 ? Math.min(loadMiles, cap) : loadMiles;
}

const FREE: Pick<TruckState, "duty" | "driveMin" | "shiftMin" | "loadMiles"> = {
  duty: "off_duty",
  driveMin: SIM_DRIVE_MIN,
  shiftMin: SIM_SHIFT_MIN,
  loadMiles: 0,
};

export function simulateFleet(
  world: SimWorld,
  now: Date,
): { vehicles: TelematicsVehicle[]; positions: TelematicsPosition[]; clocks: TelematicsHosClock[]; vitals: TelematicsVitals[]; trailers: TelematicsTrailer[]; trailerPositions: TelematicsTrailerPosition[]; cameraStills: TelematicsCameraStill[] } {
  const trailers: TelematicsTrailer[] = (world.trailers ?? []).map((r) => ({ externalId: `sim-${r.id}`, name: r.unit_number }));
  const vehicles = world.trucks.map((t) => ({ externalId: `sim-${t.id}`, name: t.unit_number, vin: t.vin, plate: null }));
  const raw = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(raw)) return { vehicles, positions: [], clocks: [], vitals: [], trailers, trailerPositions: [], cameraStills: [] };
  // Whole seconds, like a provider's fix time.
  const nowMs = Math.floor(raw / 1000) * 1000;
  const stamp = new Date(nowMs).toISOString();

  // The truck-load rule (src/lib/dispatch/truck-load.ts, the same as live_truck_list): a load in
  // transit before a planned one, then the earliest first pickup, then the id. A stable sort, so
  // hand-built worlds without ids keep their array order on a tie.
  const known = new Set(world.trucks.map((t) => t.id));
  const ordered = world.loads.filter((l) => known.has(l.truckId) && isTruckLoadCandidate(l)).sort(compareTruckLoads);
  const states = new Map<string, TruckState>();
  /** truckId → its load by the rule. */
  const activeLoad = new Map<string, SimLoad>();
  for (const l of ordered) if (!activeLoad.has(l.truckId)) activeLoad.set(l.truckId, l);
  for (const t of world.trucks) states.set(t.id, truckState(activeLoad.get(t.id), point(world.lastDrops[t.id]), nowMs));

  const positions: TelematicsPosition[] = [];
  const vitals: TelematicsVitals[] = [];
  for (const t of world.trucks) {
    const s = states.get(t.id)!;
    if (!s.at || !isLatLng(s.at) || (s.at.lat === 0 && s.at.lng === 0)) continue;
    const odometer = ODOMETER_BASE_MI + (hash(t.id) % ODOMETER_SPREAD_MI) + odometerBase(world, t.id) + odometerLoadMiles(s.loadMiles, activeLoad.get(t.id));
    positions.push({
      externalId: `sim-${t.id}`,
      lat: s.at.lat,
      lng: s.at.lng,
      headingDeg: s.headingDeg,
      speedMph: s.speedMph,
      odometerMi: Math.round(odometer * 10) / 10,
      locatedAt: stamp,
      label: s.label,
    });
    // Engine: on while driving; idling at a stop of a load under way; off otherwise (a break, no load).
    const load = activeLoad.get(t.id);
    const engine: EngineState = s.speedMph > 0 ? "on" : load && isInTransit(load.status) && s.duty === "on_duty" ? "idle" : "off";
    // Fuel: a deterministic start per truck, falling with the miles driven; the tank refills (wraps) when low.
    const used = ((hash(t.id) % TANK_RANGE_MI) + s.loadMiles + odometerBase(world, t.id)) % TANK_RANGE_MI;
    const fuel = Math.round(FUEL_FULL - ((FUEL_FULL - FUEL_LOW) * used) / TANK_RANGE_MI);
    vitals.push({ externalId: `sim-${t.id}`, fuel: { percent: fuel, at: stamp }, engine: { state: engine, at: stamp } });
  }

  // A truck's load gives its clock to the load's driver; a driver on several trucks' loads takes the first by the rule.
  const drivenBy = new Map<string, string>(); // driverId → truckId
  for (const l of ordered) {
    if (activeLoad.get(l.truckId) === l && !drivenBy.has(l.driverId)) drivenBy.set(l.driverId, l.truckId);
  }

  const clocks: TelematicsHosClock[] = [];
  for (const d of world.drivers) {
    let truckId: string | null;
    let s: Pick<TruckState, "duty" | "driveMin" | "shiftMin" | "loadMiles">;
    const loadTruck = drivenBy.get(d.id);
    if (loadTruck !== undefined) {
      truckId = loadTruck;
      s = states.get(loadTruck)!;
    } else if (d.truckId != null && states.has(d.truckId)) {
      const busy = activeLoad.get(d.truckId);
      // The assigned truck is out on someone else's load: this driver is free, without a vehicle.
      truckId = busy && busy.driverId !== d.id ? null : d.truckId;
      s = truckId === null ? FREE : states.get(d.truckId)!;
    } else {
      continue; // no truck, no clock
    }
    const cycleUsed = CYCLE_USED_BASE_MIN + (hash(d.id) % CYCLE_USED_SPREAD_MIN);
    const drivenMin = (s.loadMiles * 60) / SIM_SPEED_MPH;
    clocks.push({
      externalDriverId: `sim-${d.id}`,
      driverName: d.name,
      externalVehicleId: truckId === null ? null : `sim-${truckId}`,
      dutyStatus: s.duty,
      driveRemainingMin: s.driveMin,
      shiftRemainingMin: s.shiftMin,
      // Floored (less time left, never more); the epsilon keeps float noise from costing a minute.
      cycleRemainingMin: Math.max(0, Math.floor(SIM_CYCLE_MIN - cycleUsed - drivenMin + 1e-9)),
      capturedAt: stamp,
    });
  }

  // Trailers. One with an active status rides with its holder's truck when that truck has a load and a
  // position. Otherwise it stands in the yard. The first active trailer without a holder (by unit number)
  // is hooked to the first truck (by unit number) that has no holder trailer of its own, has a position
  // (a truck without a point cannot be ridden with, so the next candidate is taken) and whose load is
  // en route. The rule reads the load's status, not whether the truck is driving at this minute.
  const simTrailers = world.trailers ?? [];
  const byUnit = (a: { unit_number: string }, b: { unit_number: string }) => a.unit_number.localeCompare(b.unit_number, "en", { numeric: true });
  const truckPoint = new Map(positions.map((p) => [p.externalId, p]));
  const heldTrucks = new Set(simTrailers.map((r) => r.holderTruckId).filter((id): id is string => id !== null));
  const freeTrailer = simTrailers.filter((r) => r.status === "active" && r.holderTruckId === null).sort(byUnit)[0];
  const hookTruck = world.trucks
    .filter((t) => !heldTrucks.has(t.id) && truckPoint.has(`sim-${t.id}`))
    .filter((t) => {
      const l = activeLoad.get(t.id);
      return l !== undefined && MOVING.has(l.status);
    })
    .sort(byUnit)[0];
  const lagged = new Date(nowMs - TRAILER_LAG_MS).toISOString();
  const trailerPositions: TelematicsTrailerPosition[] = simTrailers.map((r) => {
    const base = { externalId: `sim-${r.id}`, name: r.unit_number };
    const truckId = r.status !== "active" ? null : r === freeTrailer ? (hookTruck?.id ?? null) : r.holderTruckId;
    const ride = truckId !== null && activeLoad.has(truckId) ? truckPoint.get(`sim-${truckId}`) : undefined;
    if (ride) {
      // The trailer's fix is 30 s old: it sits where the truck was then, the truck's current point carried back
      // along its heading by speed x 30 s (the card carries the older fix forward by the same rule). A parked truck
      // (no speed or heading) gives the same point.
      const back = ride.headingDeg !== null && ride.speedMph !== null && ride.speedMph > 0 ? carryBack(ride, ride.headingDeg, (ride.speedMph * TRAILER_LAG_MS) / 3_600_000) : ride;
      return { ...base, lat: back.lat, lng: back.lng, headingDeg: ride.headingDeg, speedMph: ride.speedMph, locatedAt: lagged, label: ride.label };
    }
    return { ...base, lat: SIM_YARD.lat, lng: SIM_YARD.lng, headingDeg: null, speedMph: 0, locatedAt: stamp, label: SIM_YARD.label };
  });

  // Camera stills: one per truck with a position, by Samsara's trip meaning: a truck moving now is on a trip and
  // shows its start, a stopped one (parked, at a stop, on a break, with a load or not) its last trip's end. Taken a
  // deterministic 5..120 minutes ago (the same age per truck at every run); the link is a marker the image route understands.
  const expires = new Date(nowMs + STILL_LINK_MS).toISOString();
  const cameraStills: TelematicsCameraStill[] = positions.map((p) => {
    const truckId = p.externalId.slice("sim-".length);
    const ageMin = STILL_AGE_MIN_FROM + (hash(truckId) % (STILL_AGE_MIN_TO - STILL_AGE_MIN_FROM + 1));
    return {
      externalId: p.externalId,
      kind: (p.speedMph ?? 0) > 0 ? "trip_start" : "trip_end",
      takenAt: new Date(nowMs - ageMin * MINUTE_MS).toISOString(),
      url: SIM_STILL_URL,
      urlExpiresAt: expires,
    };
  });

  return { vehicles, positions, clocks, vitals, trailers, trailerPositions, cameraStills };
}

export function createSimulatorDriver(world: SimWorld, now: () => Date): TelematicsDriver {
  // The deadline is accepted for the seam's sake; the simulator does no I/O. One driver serves one sync run:
  // the clock is read once, on first use, so every read answers from the same instant.
  let instant: Date | null = null;
  const fleet = () => simulateFleet(world, (instant ??= now()));
  return {
    listVehicles: async () => fleet().vehicles,
    getPositions: async () => ({ positions: fleet().positions, cursor: null }),
    getHosClocks: async () => fleet().clocks,
    getVitals: async () => fleet().vitals,
    listTrailers: async () => fleet().trailers,
    getTrailerPositions: async () => fleet().trailerPositions,
    getCameraStills: async ({ vehicleIds, requestedSince }) => {
      const asked = new Set(vehicleIds);
      const stills = fleet().cameraStills.filter((c) => asked.has(c.externalId));
      // A photo request is answered on the next read: a still taken now (whole seconds), for an asked truck that
      // has a position and whose request is not later than the clock. The trip still stays beside it.
      const takenMs = Math.floor((instant ??= now()).getTime() / 1000) * 1000;
      const requested: TelematicsCameraStill[] = stills.flatMap((c) => {
        const since = requestedSince?.[c.externalId];
        if (!since || !(Date.parse(since) <= takenMs)) return [];
        return [{ ...c, kind: "requested", takenAt: new Date(takenMs).toISOString() }];
      });
      return [...stills, ...requested];
    },
    requestCameraStill: async () => ({ retrievalId: `sim-${crypto.randomUUID()}` }),
    checkCapabilities: async () => ({ vehicles: world.trucks.length, gps: "available", hos: "available" }),
  };
}
