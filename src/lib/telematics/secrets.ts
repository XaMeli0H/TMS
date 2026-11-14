import "server-only";

// App-side access to a room's provider token and capability report, through
// the service client. Callers guard first (the settings actions: room admin;
// the cron route: the shared secret). Every write names the room.

import { createAdminClient } from "@/lib/supabase/admin";
import { getRoomSecret, hasRoomSecret, setRoomSecret, TOKEN_SECRET } from "./secret-store";
import type { CapabilityReport } from "./types";

/** Saves (trimmed) or, with null or blank, deletes the room's Samsara token. */
export async function putRoomToken(organizationId: string, token: string | null): Promise<void> {
  await setRoomSecret(createAdminClient(), organizationId, TOKEN_SECRET, token);
}

/** The room's Samsara token, for a provider call in this process only; never return it to a client. */
export async function readRoomToken(organizationId: string): Promise<string | null> {
  return getRoomSecret(createAdminClient(), organizationId, TOKEN_SECRET);
}

/** Whether the room has a token saved: what a screen may know about it. Never decrypts the token. */
export async function hasRoomToken(organizationId: string): Promise<boolean> {
  return hasRoomSecret(createAdminClient(), organizationId, TOKEN_SECRET);
}

/**
 * Forgets the sync state that belonged to the old provider, base URL or token:
 * feed cursor, retry_after, last error, capability report and last attempt; a
 * running sync's claim is dropped, so that run's finish changes nothing.
 * Call it after the admin guard whenever one of the three changes.
 */
export async function resetSyncState(organizationId: string): Promise<void> {
  const { error } = await createAdminClient().rpc("reset_telematics_sync", { p_org: organizationId });
  if (error) throw new Error("sync_reset_failed");
}

/** Stores the last capability report on the room's connection row (service-only column). */
export async function saveCapabilities(organizationId: string, report: CapabilityReport): Promise<void> {
  const { error } = await createAdminClient()
    .from("telematics_connections")
    .update({ capabilities: { vehicles: report.vehicles, gps: report.gps, hos: report.hos } })
    .eq("organization_id", organizationId);
  if (error) throw new Error("capabilities_save_failed");
}
