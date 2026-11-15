// Driver factory: the only code that names a provider implementation.
// Everything else works through TelematicsDriver.

import { TelematicsError } from "./errors";
import { createSamsaraDriver } from "./samsara";
import { createSimulatorDriver, type SimWorld } from "./simulator";
import type { TelematicsConfig, TelematicsDriver, TelematicsProvider } from "./types";

export type { SimWorld };

export interface DriverContext {
  /** Provider token; never logged, never put in an error. */
  token: string | null;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Simulator only: the room's trucks, drivers and loads. */
  world?: SimWorld;
  sleep?: (ms: number) => Promise<void>;
  /** Samsara: false reports a 429 at once instead of waiting a short one out and retrying (the settings screen); the sync leaves it out. */
  retryRateLimit?: boolean;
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
