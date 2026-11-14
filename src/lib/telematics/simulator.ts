// The simulator driver: stands in for a GPS provider until a real token
// exists. Given the room's trucks, drivers and active loads it computes,
// deterministically from `now`, where each truck is and what each driver's
// hours-of-service clock shows. Pure: no database, no network, no clock of
// its own (time comes only from the `now` argument).
//
// The motion model agrees with the ETA module (src/lib/dispatch/eta.ts):
// 55 mph, great circle × 1.2, an 11-hour driving limit then a 10-hour break.
// Telematics never stamps arrival: a truck that reaches its stop parks there.

import { greatCircleMiles, isLatLng, ROAD_FACTOR, type LatLng } from "@/lib/dispatch/distance";
import type { TelematicsDriver, TelematicsHosClock, TelematicsPosition, TelematicsVehicle, DutyStatus } from "./types";

// Becomes a re-export from @/types/database when the loads schema lands.
export type LoadStatus =
  | "booked"
  | "assigned"
  | "en_route_to_shipper"
  | "at_shipper"
  | "loaded"
  | "en_route_to_receiver"
  | "at_receiver"
  | "delivered"
  | "cancelled";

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

export interface SimStop {
  lat: number | null;
  lng: number | null;
  arrived_at: string | null;
  departed_at: string | null;
}

export interface SimLoad {
  truckId: string;
  driverId: string;
  status: LoadStatus;
  /** occurred_at of the event to en_route_to_shipper. */
  startedAt: string | null;
  stops: SimStop[];
}

export interface SimWorld {
  trucks: { id: string; unit_number: string; vin: string | null }[];
  drivers: { id: string; driver_number: string; name: string; truckId: string | null }[];
  loads: SimLoad[];
  /** truckId → last delivery place of its latest delivered load. */
  lastDrops: Record<string, { lat: number; lng: number }>;
}

const INACTIVE: ReadonlySet<LoadStatus> = new Set(["booked", "delivered", "cancelled"]);
const MOVING: ReadonlySet<LoadStatus> = new Set(["en_route_to_shipper", "en_route_to_receiver"]);

/** Driving minutes after `elapsedMin` minutes on the road: 11 hours on, 10 off. */
export function simDrivingMinutes(elapsedMin: number): number {
  if (!Number.isFinite(elapsedMin) || elapsedMin <= 0) return 0;
  return Math.floor(elapsedMin / SIM_DAY_MIN) * SIM_DRIVE_MIN + Math.min(elapsedMin % SIM_DAY_MIN, SIM_DRIVE_MIN);
}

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

/** Initial great-circle bearing, whole degrees 0..359. */
function bearingDeg(a: LatLng, b: LatLng): number {
  const dLng = rad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLng);
  const deg = Math.round((Math.atan2(y, x) * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}

function point(p: { lat: number | null; lng: number | null } | undefined): LatLng | null {
  if (!p || !isLatLng(p)) return null;
  return { lat: p.lat as number, lng: p.lng as number };
}

/** What one truck is doing at `now`. */
interface TruckState {
  at: LatLng | null;
  speedMph: number;
  headingDeg: number | null;
  /** Road miles covered on the current leg. */
  legMiles: number;
  /** Driving minutes spent on the current leg (whole). */
  legDrivenMin: number;
  duty: DutyStatus;
  driveMin: number;
  shiftMin: number;
}

function parked(at: LatLng | null, duty: "on_duty" | "off_duty", legMiles = 0, legDrivenMin = 0): TruckState {
  return { at, speedMph: 0, headingDeg: null, legMiles, legDrivenMin, duty, driveMin: SIM_DRIVE_MIN, shiftMin: SIM_SHIFT_MIN };
}

function moving(load: SimLoad, currentIdx: number, lastDrop: LatLng | null, nowMs: number): TruckState {
  const dest = point(load.stops[currentIdx]);
  const prev = currentIdx > 0 ? load.stops[currentIdx - 1] : null;
  const origin = prev ? point(prev) : (lastDrop ?? point(load.stops[0]));
  const startIso = prev ? prev.departed_at : load.startedAt;
  if (!dest || !origin) return parked(null, "off_duty");

  const startMs = startIso ? Date.parse(startIso) : Number.NaN;
  // No usable start, or a start still ahead: waiting at the origin.
  if (Number.isNaN(startMs) || startMs > nowMs) return parked(origin, "off_duty");

  const legRoadMiles = greatCircleMiles(origin, dest) * ROAD_FACTOR;
  if (legRoadMiles === 0) return parked(dest, "on_duty");

  const elapsed = (nowMs - startMs) / MINUTE_MS;
  const fraction = Math.min(1, (SIM_SPEED_MPH * simDrivingMinutes(elapsed)) / 60 / legRoadMiles);
  if (fraction >= 1) {
    const legMin = Math.ceil((legRoadMiles / SIM_SPEED_MPH) * 60);
    return parked(dest, "on_duty", legRoadMiles, legMin);
  }

  const at = {
    lat: origin.lat + (dest.lat - origin.lat) * fraction,
    lng: origin.lng + (dest.lng - origin.lng) * fraction,
  };
  const phase = elapsed % SIM_DAY_MIN;
  const driving = phase < SIM_DRIVE_MIN;
  return {
    at,
    speedMph: driving ? SIM_SPEED_MPH : 0,
    headingDeg: driving ? bearingDeg(origin, dest) : null,
    legMiles: legRoadMiles * fraction,
    legDrivenMin: Math.floor(simDrivingMinutes(elapsed)),
    duty: driving ? "driving" : "sleeper_berth",
    // Floored: a clock may only err on the side of less time left.
    driveMin: driving ? Math.floor(SIM_DRIVE_MIN - phase) : 0,
    shiftMin: driving ? Math.max(0, Math.floor(SIM_SHIFT_MIN - phase)) : 0,
  };
}

function truckState(load: SimLoad | undefined, lastDrop: LatLng | null, nowMs: number): TruckState {
  if (!load) return parked(lastDrop, "off_duty");
  if (load.stops.length === 0) return parked(lastDrop, "off_duty");
  // Current stop: first without departed_at; when all have departed, the last.
  const found = load.stops.findIndex((s) => !s.departed_at);
  const currentIdx = found === -1 ? load.stops.length - 1 : found;

  if (MOVING.has(load.status)) return moving(load, currentIdx, lastDrop, nowMs);
  if (load.status === "assigned") return parked(lastDrop ?? point(load.stops[0]), "off_duty");
  // at_shipper, loaded, at_receiver: at the current stop.
  return parked(point(load.stops[currentIdx]), "on_duty");
}

export function simulateFleet(
  world: SimWorld,
  now: Date,
): { vehicles: TelematicsVehicle[]; positions: TelematicsPosition[]; clocks: TelematicsHosClock[] } {
  const vehicles = world.trucks.map((t) => ({ externalId: `sim-${t.id}`, name: t.unit_number, vin: t.vin, plate: null }));
  const raw = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(raw)) return { vehicles, positions: [], clocks: [] };
  // Whole seconds, like a provider's fix time.
  const nowMs = Math.floor(raw / 1000) * 1000;
  const stamp = new Date(nowMs).toISOString();

  const states = new Map<string, TruckState>();
  for (const t of world.trucks) {
    // The first active load of the truck, in array order.
    const load = world.loads.find((l) => l.truckId === t.id && !INACTIVE.has(l.status));
    states.set(t.id, truckState(load, point(world.lastDrops[t.id]), nowMs));
  }

  const positions: TelematicsPosition[] = [];
  for (const t of world.trucks) {
    const s = states.get(t.id)!;
    if (!s.at || !isLatLng(s.at) || (s.at.lat === 0 && s.at.lng === 0)) continue;
    const odometer = ODOMETER_BASE_MI + (hash(t.id) % ODOMETER_SPREAD_MI) + s.legMiles;
    positions.push({
      externalId: `sim-${t.id}`,
      lat: s.at.lat,
      lng: s.at.lng,
      headingDeg: s.headingDeg,
      speedMph: s.speedMph,
      odometerMi: Math.round(odometer * 10) / 10,
      locatedAt: stamp,
      label: null,
    });
  }

  const clocks: TelematicsHosClock[] = [];
  for (const d of world.drivers) {
    const s = d.truckId != null ? states.get(d.truckId) : undefined;
    if (!s) continue;
    const cycleUsed = CYCLE_USED_BASE_MIN + (hash(d.id) % CYCLE_USED_SPREAD_MIN);
    clocks.push({
      externalDriverId: `sim-${d.id}`,
      driverName: d.name,
      externalVehicleId: `sim-${d.truckId}`,
      dutyStatus: s.duty,
      driveRemainingMin: s.driveMin,
      shiftRemainingMin: s.shiftMin,
      cycleRemainingMin: Math.max(0, SIM_CYCLE_MIN - cycleUsed - s.legDrivenMin),
      capturedAt: stamp,
    });
  }

  return { vehicles, positions, clocks };
}

export function createSimulatorDriver(world: SimWorld, now: () => Date): TelematicsDriver {
  // The deadline is accepted for the seam's sake; the simulator does no I/O.
  return {
    listVehicles: async () => simulateFleet(world, now()).vehicles,
    getPositions: async () => ({ positions: simulateFleet(world, now()).positions, cursor: null }),
    getHosClocks: async () => simulateFleet(world, now()).clocks,
    checkCapabilities: async () => ({ vehicles: world.trucks.length, gps: "available", hos: "available" }),
  };
}
