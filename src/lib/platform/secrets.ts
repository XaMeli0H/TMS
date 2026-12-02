import "server-only";

// App-side access to the platform's Anthropic key, through the service client.
// Callers guard first (the platform settings actions: requirePlatform; the rate
// confirmation read: loads edit in a room). The key is used in this process
// only and never returned to a client.

import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { ANTHROPIC_KEY, getPlatformSecret, hasPlatformSecret, setPlatformSecret } from "./secret-store";

export { ANTHROPIC_KEY };

/** Saves (trimmed) or, with null or blank, deletes the Anthropic key. */
export async function putAnthropicKey(key: string | null): Promise<void> {
  await setPlatformSecret(createAdminClient(), ANTHROPIC_KEY, key);
}

/** The Anthropic key for a model call in this process; null when none is set. */
export async function readAnthropicKey(): Promise<string | null> {
  return getPlatformSecret(createAdminClient(), ANTHROPIC_KEY);
}

/** Whether the key is set (once per request): what a screen may know about it. A failed read counts as not set. */
export const anthropicKeyConfigured = cache(async (): Promise<boolean> => {
  try {
    return await hasPlatformSecret(createAdminClient(), ANTHROPIC_KEY);
  } catch {
    return false;
  }
});
