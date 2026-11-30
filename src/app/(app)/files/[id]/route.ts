import { requireSession } from "@/lib/auth/guards";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

/** How long the address the browser is sent to stays valid (the design: 60 seconds). */
const VIEW_URL_SECONDS = 60;

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });

/**
 * View a room file: any signed-in user with an active room. The file must be a
 * live one of that room, read through room_file_list as the user, so RLS hides
 * a file whose owner the user may not see (no trucks view, another room): that
 * reads as missing. The browser is then sent to a signed storage address valid
 * for 60 seconds, signed as the user (the bucket's select policy is the second
 * layer). Anything else is a plain 404.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  if (!s.organization) return notFound();
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("room_file_list")
    .select("file_path")
    .eq("organization_id", s.organization.id)
    .eq("id", id.toLowerCase())
    .is("archived_at", null)
    .maybeSingle();
  if (error) console.error("[room-files] view read failed:", error.code, error.message);
  const path = (data as { file_path?: string } | null)?.file_path;
  if (!path) return notFound();
  const signed = await supabase.storage.from("room-files").createSignedUrl(path, VIEW_URL_SECONDS);
  if (signed.error || !signed.data) {
    console.error("[room-files] view sign failed:", signed.error?.message);
    return notFound();
  }
  return new Response(null, { status: 302, headers: { location: signed.data.signedUrl, "cache-control": "no-store" } });
}
