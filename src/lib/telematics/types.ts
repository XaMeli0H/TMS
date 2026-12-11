// The telematics seam: every provider driver implements TelematicsDriver and
// the rest of TMS (sync, settings, live map) works only through it. Values are
// already in US units here: miles, mph, whole minutes, ISO timestamps.
//
// No `server-only`: the sync core and the seed script import this from Node.

import type { CapabilityState, DutyStatus, EngineState, TelematicsProvider } from "@/types/database";
import type { Deadline } from "./budget";
import { TelematicsError } from "./errors";

// Database-facing unions: declared once in src/types/database.ts (migration 0009), re-exported here.
export type { TelematicsProvider, DutyStatus, TelematicsErrorCode, CapabilityState, EngineState } from "@/types/database";

export const PROVIDERS: readonly { value: TelematicsProvider; label: string }[] = [
  { value: "samsara", label: "Samsara" },
  { value: "simulator", label: "Simulator" },
];

/**
 * The simulator's camera-still link: a marker stored where a provider's https link would be (migration 0037
 * accepts exactly this or https). The sync plan lets it through; the still route sends the browser to the demo
 * picture for it.
 */
export const SIM_STILL_URL = "sim:camera-still";

/** A vehicle as the provider lists it. */
export interface TelematicsVehicle {
  externalId: string;
  name: string;
  vin: string | null;
  plate: string | null;
  /** Present only when the provider sends them (used when trucks are added from the provider's list). */
  make?: string;
  model?: string;
  year?: number;
}

/**
 * Latest known point of a vehicle. A vehicle without a usable fix has no
 * position at all: zero coordinates would look like data, not its absence.
 */
export interface TelematicsPosition {
  externalId: string;
  lat: number;
  lng: number;
  /** Whole degrees 0..359. */
  headingDeg: number | null;
  speedMph: number | null;
  odometerMi: number | null;
  /** Time of the fix (ISO), not of the response. */
  locatedAt: string;
  /** Human place description from the provider, if any. */
  label: string | null;
}

/** Hours-of-service clocks of one driver, in whole minutes. */
export interface TelematicsHosClock {
  externalDriverId: string;
  driverName: string;
  externalVehicleId: string | null;
  dutyStatus: DutyStatus;
  driveRemainingMin: number | null;
  shiftRemainingMin: number | null;
  cycleRemainingMin: number | null;
  capturedAt: string;
}

/**
 * Latest fuel level and engine state of a vehicle. Each part is null when the
 * provider sent none (or none readable); a vehicle with neither is not listed.
 * `at` is the provider's time of the reading (ISO), for the engine as well; it is not known to be when the state began.
 */
export interface TelematicsVitals {
  externalId: string;
  /** Fuel tank level as the provider sent it (percent; the sync rounds and range-checks it). */
  fuel: { percent: number; at: string } | null;
  engine: { state: EngineState; at: string } | null;
}

/** A trailer as the provider lists it. */
export interface TelematicsTrailer {
  externalId: string;
  name: string;
}

/** Latest known point of a trailer (its tracker's fix). A trailer without a usable fix has no position at all. */
export interface TelematicsTrailerPosition {
  externalId: string;
  name: string;
  lat: number;
  lng: number;
  /** Whole degrees 0..359. */
  headingDeg: number | null;
  speedMph: number | null;
  /** Time of the fix (ISO), not of the response. */
  locatedAt: string;
  label: string | null;
}

/** A road-facing camera still of a vehicle (the provider's time and short-lived link). externalId is the provider's vehicle id. */
export interface TelematicsCameraStill {
  externalId: string;
  /** "requested": taken because of "Request new photo" (0052). */
  kind: "trip_start" | "trip_end" | "requested";
  /** ISO time the still was taken. */
  takenAt: string;
  /** The provider's link: a secret of the server, never shown to a client. */
  url: string;
  /** ISO time the link stops working. */
  urlExpiresAt: string;
}

/**
 * What the provider says about one requested image. "refused" is final: "no_footage" when the camera
 * has nothing for that moment (it was not recording), "upload_failed" when the image could not be
 * brought in from the camera.
 */
export type CameraRetrieval =
  | { state: "available"; still: TelematicsCameraStill }
  | { state: "pending" }
  | { state: "refused"; reason: CameraRefusal };
export type CameraRefusal = "no_footage" | "upload_failed";

/**
 * Thrown by listTrailers, getTrailerPositions and getCameraStills when the read stopped before
 * the provider's last page (the run's deadline or the page cap): a partial
 * list must never be linked or shown as the whole. Still an "unavailable" error
 * to every other caller; the sync reports it as skipped "budget".
 */
export class TelematicsIncomplete extends TelematicsError {
  constructor() {
    super("unavailable");
    this.name = "TelematicsIncomplete";
  }
}

export interface CapabilityReport {
  vehicles: number;
  gps: CapabilityState;
  hos: CapabilityState;
}

/** One page of the positions feed; pass `cursor` back as `after` next time. */
export interface PositionsPage {
  positions: TelematicsPosition[];
  cursor: string | null;
}

export interface TelematicsDriver {
  /** Stops at the deadline (between pages and in each request's timeout). */
  listVehicles(opts?: { deadline?: Deadline }): Promise<TelematicsVehicle[]>;
  /** Positions since `after` (a feed cursor); without it, the latest of each vehicle. Stops at the deadline. */
  getPositions(opts?: { after?: string | null; deadline?: Deadline }): Promise<PositionsPage>;
  /** Absent when the provider has no hours of service. */
  getHosClocks?(opts?: { deadline?: Deadline }): Promise<TelematicsHosClock[]>;
  /** Latest fuel and engine state of each vehicle. Absent when the provider has no fuel or engine data. */
  getVitals?(opts?: { deadline?: Deadline }): Promise<TelematicsVitals[]>;
  /** Absent when the provider has no trailers. All of them, or it throws TelematicsIncomplete (never a partial list). */
  listTrailers?(opts?: { deadline?: Deadline }): Promise<TelematicsTrailer[]>;
  /** Latest GPS point of each trailer; throws TelematicsIncomplete when the read stopped early. Absent when the provider has no trailer positions. */
  getTrailerPositions?(opts?: { deadline?: Deadline }): Promise<TelematicsTrailerPosition[]>;
  /** The latest kept road-facing still of each given vehicle (last 23 hours). Absent when the provider has no camera stills. Throws TelematicsIncomplete when the read stopped early. */
  getCameraStills?(opts: { vehicleIds: readonly string[]; requestedSince?: Readonly<Record<string, string>>; deadline?: Deadline }): Promise<TelematicsCameraStill[]>;
  /**
   * 0052: asks the vehicle's road-facing camera for one image at `at` (ISO). The image comes back later
   * from getCameraStills as kind "requested" when `requestedSince` names the vehicle with that time.
   * Absent when the provider cannot. A token without the camera scope throws "licence".
   */
  requestCameraStill?(opts: { vehicleId: string; at: string; deadline?: Deadline }): Promise<{ retrievalId: string }>;
  /**
   * The state of one request made by requestCameraStill, read by its own id: the image (kind "requested",
   * whatever time the provider's closest frame carries), still waiting, or the provider's refusal.
   * Absent when the provider answers requests only through getCameraStills (the simulator).
   */
  getCameraRetrieval?(opts: { retrievalId: string; vehicleId: string; deadline?: Deadline }): Promise<CameraRetrieval>;
  /** 0044: the vehicle's odometer readings between `start` and `end` (ISO), OBD and GPS, in miles. Absent when the provider has no odometer history. Throws TelematicsIncomplete when the read stopped early. */
  getOdometerHistory?(opts: { vehicleId: string; start: string; end: string; deadline?: Deadline }): Promise<OdometerReading[]>;
  checkCapabilities(opts?: { deadline?: Deadline }): Promise<CapabilityReport>;
}

/** One odometer reading (0044): its time (ISO), the odometer in miles, and where it came from. */
export interface OdometerReading {
  at: string;
  miles: number;
  source: "obd" | "gps";
}

/** Non-secret part of a connection (the `config` column). The token lives elsewhere. */
export interface TelematicsConfig {
  baseUrl?: string;
}
