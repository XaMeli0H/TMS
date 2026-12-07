"use server";

import { ActionError } from "@/lib/actions/action-error";
import { requireSession } from "@/lib/auth/guards";
import { pushConfigured } from "@/lib/notifications/push";
import { sendTestToUser } from "@/lib/notifications/server";
import { parseMutedKinds, parseSubscription } from "@/lib/notifications/subscription";
import { createClient } from "@/lib/supabase/server";

// Push devices and notification switches of the signed-in user. Personal
// settings, not room data: requireSession, no audit (AGENTS.md). The writes go
// through the 0049 functions, which act on the caller's own rows only.

export type PushResult = { ok: boolean; error?: string };

/** Saves this browser's subscription for the caller and turns push on. */
export async function savePushSubscription(json: unknown, userAgent: string | null): Promise<PushResult> {
  await requireSession();
  if (!pushConfigured()) return { ok: false, error: "Push is not set up" };
  const sub = parseSubscription(json);
  if (sub === null) throw new ActionError("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("push_subscription_save", {
    p_endpoint: sub.endpoint,
    p_p256dh: sub.p256dh,
    p_auth: sub.auth,
    p_user_agent: typeof userAgent === "string" ? userAgent.slice(0, 300) : "",
  });
  if (error) {
    console.error("[push] save failed:", error.code ?? "db");
    return { ok: false, error: "Could not turn on push" };
  }
  return { ok: true };
}

/** Forgets this browser's subscription; other devices keep theirs. */
export async function removePushSubscription(endpoint: string): Promise<PushResult> {
  await requireSession();
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 2000) throw new ActionError("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("push_subscription_remove", { p_endpoint: endpoint });
  if (error) {
    console.error("[push] remove failed:", error.code ?? "db");
    return { ok: false, error: "Could not turn off push" };
  }
  return { ok: true };
}

/** One test push to every live device of the caller. */
export async function sendTestPush(): Promise<PushResult> {
  const s = await requireSession();
  if (!pushConfigured()) return { ok: false, error: "Push is not set up" };
  try {
    return (await sendTestToUser(s.userId)) ? { ok: true } : { ok: false, error: "No device took the test. Turn push on again on this device." };
  } catch {
    console.error("[push] test failed:", "send_failed");
    return { ok: false, error: "Could not send a test" };
  }
}

/** The caller's switches: the kinds turned off, and push on or off for all devices. */
export async function saveNotificationSettings(muted: unknown, pushEnabled: unknown): Promise<PushResult> {
  await requireSession();
  const kinds = parseMutedKinds(muted);
  if (kinds === null || typeof pushEnabled !== "boolean") throw new ActionError("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("notification_settings_save", { p_muted_kinds: kinds, p_push_enabled: pushEnabled });
  if (error) {
    console.error("[push] settings failed:", error.code ?? "db");
    return { ok: false, error: "Could not save" };
  }
  return { ok: true };
}
