// The telematics seam: every provider driver implements TelematicsDriver and
// the rest of TMS (sync, settings, live map) works only through it. Values are
// already in US units here: miles, mph, whole minutes, ISO timestamps.
//
// No `server-only`: the sync core and the seed script import this from Node.

import type { Deadline } from "./budget";

// Database-facing unions. Phase 3 Task 1 declares the same unions in
// src/types/database.ts; when it lands these become re-exports from there.
export type TelematicsProvider = "samsara" | "simulator";
export type DutyStatus =
  | "off_duty"
  | "sleeper_berth"
  | "driving"
  | "on_duty"
  | "yard_move"
  | "personal_conveyance"
  | "unknown";
export type TelematicsErrorCode =
  | "auth"
  | "licence"
  | "rate_limited"
  | "unavailable"
  | "bad_response"
  | "no_token"
  | "internal";

export const PROVIDERS: readonly { value: TelematicsProvider; label: string }[] = [
  { value: "samsara", label: "Samsara" },
  { value: "simulator", label: "Simulator" },
];

/** A vehicle as the provider lists it. */
export interface TelematicsVehicle {
  externalId: string;
  name: string;
  vin: string | null;
  plate: string | null;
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

/** `not_licensed`: the provider plan lacks it; `not_supported`: the driver cannot do it. */
export type CapabilityState = "available" | "not_licensed" | "not_supported";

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
  checkCapabilities(opts?: { deadline?: Deadline }): Promise<CapabilityReport>;
}

/** Non-secret part of a connection (the `config` column). The token lives elsewhere. */
export interface TelematicsConfig {
  baseUrl?: string;
}
