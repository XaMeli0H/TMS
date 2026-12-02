"use server";

import { revalidatePath } from "next/cache";
import { requirePlatform } from "@/lib/auth/guards";
import { recordPlatformOnlyAuditEvent } from "@/lib/platform/audit";
import { putAnthropicKey } from "@/lib/platform/secrets";
import type { FormState } from "@/lib/masterdata/form";

// The platform's settings (group 3, point 5): the one Anthropic API key every
// room's rate confirmation reads use. requirePlatform() first; the key goes
// only to Vault and never comes back (not in the state, the audit row or a
// log). The audit row goes to the admin's active room (platform_audit_log
// rows belong to a room); without one the form says to enter a room.

const PATH = "/platform/settings";
/** Vault's own limit (set_platform_secret). */
const MAX_KEY = 4096;

export type KeyFormState = FormState & { done?: "set" | "removed" };

/** Saves (replaces) the key: field `key`, an Anthropic key ("sk-ant-…", at most 4096 characters). */
export async function saveAnthropicKey(_prev: KeyFormState, form: FormData): Promise<KeyFormState> {
  const s = await requirePlatform();
  const org = s.organization?.id;
  if (!org) return { error: "platform_room_required" };
  const raw = form.get("key");
  const key = typeof raw === "string" ? raw.trim() : "";
  if (!key.startsWith("sk-ant-") || key.length <= "sk-ant-".length || key.length > MAX_KEY) return { fieldErrors: { key: "invalid_key" } };
  try {
    await putAnthropicKey(key);
  } catch {
    return { error: "save_failed" };
  }
  await recordPlatformOnlyAuditEvent({ organizationId: org, entityType: "platform_setting", entityId: null, action: "anthropic_key_set" });
  revalidatePath(PATH);
  return { done: "set" };
}

/** Removes the key: rate confirmation reads stop until a new one is saved. */
export async function removeAnthropicKey(): Promise<KeyFormState> {
  const s = await requirePlatform();
  const org = s.organization?.id;
  if (!org) return { error: "platform_room_required" };
  try {
    await putAnthropicKey(null);
  } catch {
    return { error: "save_failed" };
  }
  await recordPlatformOnlyAuditEvent({ organizationId: org, entityType: "platform_setting", entityId: null, action: "anthropic_key_removed" });
  revalidatePath(PATH);
  return { done: "removed" };
}
