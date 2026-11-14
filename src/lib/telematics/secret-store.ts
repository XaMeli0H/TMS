// The only caller of public.get_room_secret() / set_room_secret() / has_room_secret()
// (Vault, service role only). No `server-only`: it receives the service client,
// so the sync core and the seed (run by tsx) can use it; app code goes through
// the server-only wrapper ./secrets.ts.
//
// A secret value never leaves this module except as the return value of
// getRoomSecret: it is never logged, never put in an error (errors are fixed
// codes), and it is trimmed on the way in and out.

import type { SupabaseClient } from "@supabase/supabase-js";

/** Name of a room's Samsara API token in Vault ('room:<id>:samsara_token'). */
export const TOKEN_SECRET = "samsara_token";

/** The database checks the same pattern; checking first keeps a bad name off the wire. */
const NAME = /^[a-z_]{1,40}$/;
/** Fixed words set_room_secret raises (never a value). */
const KNOWN_REFUSALS = new Set(["invalid_secret_name", "invalid_secret_room", "invalid_secret_value"]);

function checkName(name: string): void {
  if (!NAME.test(name)) throw new Error("invalid_secret_name");
}

/** Room `organizationId`'s secret `name`, trimmed; null when there is none or it is blank. */
export async function getRoomSecret(admin: SupabaseClient, organizationId: string, name: string): Promise<string | null> {
  checkName(name);
  const { data, error } = await admin.rpc("get_room_secret", { p_org: organizationId, p_name: name });
  if (error) throw new Error("secret_read_failed");
  if (typeof data !== "string") return null;
  const value = data.trim();
  return value === "" ? null : value;
}

/** Whether room `organizationId` has secret `name`; asks without decrypting it. */
export async function hasRoomSecret(admin: SupabaseClient, organizationId: string, name: string): Promise<boolean> {
  checkName(name);
  const { data, error } = await admin.rpc("has_room_secret", { p_org: organizationId, p_name: name });
  if (error) throw new Error("secret_read_failed");
  return data === true;
}

/**
 * Stores room `organizationId`'s secret `name`, trimmed; null or blank deletes
 * it. Fails with one of the codes invalid_secret_name, invalid_secret_room,
 * invalid_secret_value (a control character or over 4096 characters) or
 * secret_write_failed.
 */
export async function setRoomSecret(admin: SupabaseClient, organizationId: string, name: string, value: string | null): Promise<void> {
  checkName(name);
  const trimmed = value?.trim() ?? "";
  const { error } = await admin.rpc("set_room_secret", { p_org: organizationId, p_name: name, p_secret: trimmed === "" ? null : trimmed });
  if (error) throw new Error(KNOWN_REFUSALS.has(error.message) ? error.message : "secret_write_failed");
}
