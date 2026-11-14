import "server-only";

// Server entry points of the sync, with the service client. Callers guard
// first: the cron route checks the shared secret; "Sync now" (the settings
// action) checks the room admin's rights for this room.

import { createAdminClient } from "@/lib/supabase/admin";
import { runRoomSync, runSweep, type RoomSyncResult } from "./sync-core";

/** "Sync now" for one room: the manual claim (20-second cooldown). */
export async function syncRoomNow(organizationId: string): Promise<RoomSyncResult> {
  return runRoomSync(createAdminClient(), organizationId, { manual: true });
}

/** The cron sweep over every enabled room. */
export async function syncAllRooms(): Promise<RoomSyncResult[]> {
  return runSweep(createAdminClient());
}
