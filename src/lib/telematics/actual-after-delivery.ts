import "server-only";
// The fill of a load's actual miles right after it is delivered (spec
// 2026-12-01, decision 359): called from advanceLoad inside after(), so the
// person's step never waits for Samsara. Never throws; the late sweep
// (fillRecentActualMiles) retries what this misses.
import { createAdminClient } from "@/lib/supabase/admin";
import { fillActualMiles } from "./odometer";

export async function fillActualMilesAfterDelivery(organizationId: string, loadId: string): Promise<void> {
  try {
    await fillActualMiles(createAdminClient(), organizationId, loadId);
  } catch {
    // The sweep tries again.
  }
}
