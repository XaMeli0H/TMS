import { requireSession } from "@/lib/auth/guards";
import { GONE_PATH, openTarget } from "@/lib/notifications/open";
import { isUuid } from "@/lib/shell/choices";
import { writeActiveRoomCookie } from "@/lib/shell/cookie-options";
import { createClient } from "@/lib/supabase/server";

const go = (to: string) => new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store" } });

/**
 * Opens a notice (the bell's rows and the push's address): the caller's own
 * row, read through notification_inbox, which shows only rows the caller may
 * still read. A row of another room of the caller switches the active room
 * first, like the room switcher. The row is marked read, then the browser goes
 * to its page; anything else goes to the list with "This notice is no longer available".
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  const { id } = await ctx.params;
  if (!isUuid(id)) return go(GONE_PATH);
  const supabase = await createClient();
  // Any room of the caller: the push may come from a room that is not the active one.
  const { data, error } = await supabase.from("notification_inbox").select("organization_id, href").eq("id", id.toLowerCase()).maybeSingle();
  if (error) console.error("[notifications] open read failed:", error.code ?? "db");
  const target = openTarget(s, (data as { organization_id: string; href: string } | null) ?? null);
  if (target.to === GONE_PATH) return go(GONE_PATH);
  if (target.switchTo) await writeActiveRoomCookie(target.switchTo);
  const read = await supabase.rpc("notification_mark_read", { p_ids: [id.toLowerCase()] });
  if (read.error) console.error("[notifications] open mark read failed:", read.error.code ?? "db");
  return go(target.to);
}
