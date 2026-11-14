// Driver factory: the only code that names a provider implementation.
// Everything else works through TelematicsDriver.
//
// Placeholders: Task 3 replaces `createSamsaraDriver` with the import from
// ./samsara and Task 4 replaces `createSimulatorDriver` and `SimWorld` with
// the imports from ./simulator (keep `export type { SimWorld }` here). Until
// then both build a driver whose every call fails with "unavailable".

import { TelematicsError } from "./errors";
import type { TelematicsConfig, TelematicsDriver, TelematicsProvider } from "./types";

/** Placeholder of the simulator's world (Task 4 owns the real shape). */
export interface SimWorld {
  trucks: { id: string; unit_number: string; vin: string | null }[];
  drivers: { id: string; driver_number: string; name: string; truckId: string | null }[];
  loads: unknown[];
  lastDrops: Record<string, { lat: number; lng: number }>;
}

export interface DriverContext {
  /** Provider token; never logged, never put in an error. */
  token: string | null;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Simulator only: the room's trucks, drivers and loads. */
  world?: SimWorld;
  sleep?: (ms: number) => Promise<void>;
}

function unavailableDriver(): TelematicsDriver {
  const fail = () => Promise.reject(new TelematicsError("unavailable"));
  return { listVehicles: fail, getPositions: fail, getHosClocks: fail, checkCapabilities: fail };
}

// Replaced in Task 3.
function createSamsaraDriver(
  config: TelematicsConfig,
  ctx: Required<Pick<DriverContext, "token">> & DriverContext,
): TelematicsDriver {
  void config;
  void ctx;
  return unavailableDriver();
}

// Replaced in Task 4.
function createSimulatorDriver(world: SimWorld, now: () => Date): TelematicsDriver {
  void world;
  void now;
  return unavailableDriver();
}

export function createDriver(
  conn: { provider: TelematicsProvider; config: TelematicsConfig },
  ctx: DriverContext,
): TelematicsDriver {
  switch (conn.provider) {
    case "samsara": {
      const token = ctx.token?.trim();
      if (!token) throw new TelematicsError("auth");
      return createSamsaraDriver(conn.config, { ...ctx, token });
    }
    case "simulator":
      if (!ctx.world) throw new TelematicsError("unavailable");
      return createSimulatorDriver(ctx.world, ctx.now ?? (() => new Date()));
    default:
      // A provider value from the database that this build does not know.
      throw new TelematicsError("unavailable");
  }
}
