import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { ReassignMember } from "./types";

/**
 * The "Change dispatcher" picker (dispatchers Task 6): the active members of
 * `organizationId` who may work loads (dispatcher_options, 0042), by name.
 * A short list (a room's members), read in one call.
 */
export async function listDispatcherOptions(organizationId: string): Promise<ReassignMember[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("dispatcher_options", { p_org: organizationId });
  if (error) {
    console.error("[dispatchers] options failed:", error.code, error.message);
    throw new Error("dispatcher options failed");
  }
  return ((data ?? []) as { id: string; name: string }[]).map((m) => ({ id: m.id, name: m.name }));
}
