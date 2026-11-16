"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { COOKIE } from "@/lib/auth/cookies";
import { requireSession } from "@/lib/auth/guards";
import { latestReleaseId } from "@/lib/releases/notes";
import { cleanName, isThemeChoice, parseNavMode, parseTimezoneChoice, roomVerdict } from "@/lib/shell/choices";
import { cookieOptions, writeActiveRoomCookie } from "@/lib/shell/cookie-options";
import { createClient } from "@/lib/supabase/server";
import type { ThemeChoice } from "@/lib/theme/theme";

// Shell preferences of the signed-in user: active room, sidebar mode, theme,
// the profile name, the personal time zone, and the release notes they marked as read. Personal preferences, not room data: they run under
// requireSession and are not audited (AGENTS.md).

const MAX_NAME = 120;

/** Only a room the user is an active member of, or any non-archived room for a platform admin. */
export async function setActiveOrg(organizationId: string): Promise<void> {
  const s = await requireSession();
  let verdict = roomVerdict(s, organizationId);
  if (verdict === "lookup") {
    const supabase = await createClient();
    const { data, error } = await supabase.from("organizations").select("id, archived_at").eq("id", organizationId).maybeSingle();
    if (error) {
      console.error("[shell] room lookup failed:", error.message);
      throw new ActionError("session_unavailable");
    }
    verdict = roomVerdict(s, organizationId, data);
  }
  if (verdict === "invalid") throw new ActionError("invalid_input");
  if (verdict !== "ok") throw new ActionError("forbidden");

  await writeActiveRoomCookie(organizationId);
  // The page in hand may not exist in the new room: start from its home.
  redirect("/");
}

export async function setNavMode(mode: "full" | "rail"): Promise<void> {
  await requireSession();
  const parsed = parseNavMode(mode);
  if (!parsed) throw new ActionError("invalid_input");
  (await cookies()).set(COOKIE.nav, parsed, cookieOptions(false));
}

/** Writes profiles.theme (follows the user to other browsers) and the cookie the root layout reads. */
export async function setTheme(choice: ThemeChoice): Promise<void> {
  const s = await requireSession();
  if (!isThemeChoice(choice)) throw new ActionError("invalid_input");

  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update({ theme: choice }).eq("id", s.userId).select("id");
  if (error || !data || data.length !== 1) {
    console.error("[shell] theme save failed:", error?.message ?? "no row updated");
    throw new ActionError("save_failed");
  }
  (await cookies()).set(COOKIE.theme, choice, cookieOptions(false));
}

/**
 * Writes profiles.timezone: one of the allowed zones, or null ("Same as
 * company": follow the room's zone). Only event times read it (displayTimezone);
 * business days and stop times do not. Every screen re-renders with the new zone.
 */
export async function setTimezone(choice: string | null): Promise<void> {
  const s = await requireSession();
  const timezone = parseTimezoneChoice(choice);
  if (timezone === undefined) throw new ActionError("invalid_input");

  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update({ timezone }).eq("id", s.userId).select("id");
  if (error || !data || data.length !== 1) {
    console.error("[shell] time zone save failed:", error?.message ?? "no row updated");
    throw new ActionError("save_failed");
  }
  revalidatePath("/", "layout");
}

/** Brings this browser's theme cookie in line with the profile (another browser changed it). Takes nothing from the client. */
export async function syncThemeCookie(): Promise<void> {
  const s = await requireSession();
  (await cookies()).set(COOKIE.theme, s.profile.theme, cookieOptions(false));
}

export type ReleasesReadState = { error?: string; saved?: boolean } | undefined;

/**
 * "Mark as read" of the What's new dialog: stores the newest release id in the
 * user's own profile. Takes nothing from the client: the id is always
 * latestReleaseId() of this build. Nothing is
 * revalidated: the dialog closes itself, and the next page load reads the
 * stored id.
 */
export async function markReleasesRead(): Promise<ReleasesReadState> {
  const s = await requireSession();
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update({ release_seen: latestReleaseId() }).eq("id", s.userId).select("id");
  if (error || !data || data.length !== 1) {
    console.error("[shell] release notes save failed:", error?.message ?? "no row updated");
    return { error: "We could not save that. Try again." };
  }
  return { saved: true };
}

/** Profile form on /settings/profile: the user's own full name. */
export async function updateProfile(_prev: { error?: string; saved?: boolean } | undefined, form: FormData): Promise<{ error?: string; saved?: boolean }> {
  const s = await requireSession();
  const fullName = cleanName(form.get("full_name"));
  if (!fullName) return { error: "Enter your name." };
  if (fullName.length > MAX_NAME) return { error: `Keep it under ${MAX_NAME} characters.` };

  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update({ full_name: fullName }).eq("id", s.userId).select("id");
  if (error || !data || data.length !== 1) {
    console.error("[shell] profile save failed:", error?.message ?? "no row updated");
    return { error: "We could not save your name. Try again." };
  }
  // The form and the sidebar show the saved name.
  revalidatePath("/", "layout");
  return { saved: true };
}
