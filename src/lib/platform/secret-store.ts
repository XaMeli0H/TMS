// The only caller of public.get_platform_secret() / set_platform_secret() /
// has_platform_secret() (0046; Vault, service role only): secrets of the whole
// platform, such as the Anthropic API key every room's rate confirmation reads
// use. No `server-only`: it receives the service client; app code goes through
// the server-only wrapper ./secrets.ts.
//
// A secret value never leaves this module except as the return value of
// getPlatformSecret: never logged, never put in an error (errors are fixed
// codes), trimmed on the way in and out.

import type { SupabaseClient } from "@supabase/supabase-js";

/** Name of the platform's Anthropic API key in Vault ('platform:anthropic_api_key'). */
export const ANTHROPIC_KEY = "anthropic_api_key";

const NAME = /^[a-z_]{1,40}$/;
const KNOWN_REFUSALS = new Set(["invalid_secret_name", "invalid_secret_value"]);

function checkName(name: string): void {
  if (!NAME.test(name)) throw new Error("invalid_secret_name");
}

/** The platform's secret `name`, trimmed; null when there is none or it is blank. */
export async function getPlatformSecret(admin: SupabaseClient, name: string): Promise<string | null> {
  checkName(name);
  const { data, error } = await admin.rpc("get_platform_secret", { p_name: name });
  if (error) throw new Error("secret_read_failed");
  if (typeof data !== "string") return null;
  const value = data.trim();
  return value === "" ? null : value;
}

/** Whether the platform has secret `name`; asks without decrypting it. */
export async function hasPlatformSecret(admin: SupabaseClient, name: string): Promise<boolean> {
  checkName(name);
  const { data, error } = await admin.rpc("has_platform_secret", { p_name: name });
  if (error) throw new Error("secret_read_failed");
  return data === true;
}

/**
 * Stores the platform's secret `name`, trimmed; null or blank deletes it.
 * Fails with invalid_secret_name, invalid_secret_value (a control character or
 * over 4096 characters) or secret_write_failed.
 */
export async function setPlatformSecret(admin: SupabaseClient, name: string, value: string | null): Promise<void> {
  checkName(name);
  const trimmed = value?.trim() ?? "";
  const { error } = await admin.rpc("set_platform_secret", { p_name: name, p_secret: trimmed === "" ? null : trimmed });
  if (error) throw new Error(KNOWN_REFUSALS.has(error.message) ? error.message : "secret_write_failed");
}
