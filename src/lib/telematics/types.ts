// The telematics seam: every provider driver implements TelematicsDriver and
// the rest of TMS (sync, settings, live map) works only through it. Values are
// already in US units here: miles, mph, whole minutes, ISO timestamps.
//
// No `server-only`: the sync core and the seed script import this from Node.

import type { CapabilityState, DutyStatus, TelematicsProvider } from "@/types/database";
import type { Deadline } from "./budget";

// Database-facing unions: declared once in src/types/database.ts (migration 0009), re-exported here.
export type { TelematicsProvider, DutyStatus, TelematicsErrorCode, CapabilityState } from "@/types/database";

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
