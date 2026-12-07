"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requireSession } from "@/lib/auth/guards";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Marking the caller's own notices read. The read mark is the user's own state,
// not room data: requireSession, no audit (AGENTS.md). The 0049 functions
// touch only the caller's rows they may still read.

const MAX_IDS = 100;

export async function markNotificationsRead(ids: unknown): Promise<{ ok: boolean }> {
  await requireSession();
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS || !ids.every(isUuid)) throw new ActionError("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("notification_mark_read", { p_ids: ids });
  if (error) {
    console.error("[notifications] mark read failed:", error.code ?? "db");
    return { ok: false };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Every unread notice of the active room. */
export async function markAllNotificationsRead(): Promise<{ ok: boolean }> {
  const s = await requireSession();
  if (!s.organization) return { ok: true };
  const supabase = await createClient();
  const { error } = await supabase.rpc("notification_mark_all_read", { p_org: s.organization.id });
  if (error) {
    console.error("[notifications] mark all read failed:", error.code ?? "db");
    return { ok: false };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
