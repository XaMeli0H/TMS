import { requireModule } from "@/lib/auth/guards";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

/** How long the address the browser is sent to stays valid (the design: 60 seconds). */
const VIEW_URL_SECONDS = 60;

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });

/**
 * View a document (Phase 4): loads view in the active room. The document must
 * be a live one of that room (read through load_document_list, filtered by the
 * session's room); the browser is then sent to a signed storage address valid
 * for 60 seconds, signed as the user (the bucket's select policy is the second
 * layer). Anything else is a plain 404: another room's document reads as missing.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireModule("loads", "view");
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("load_document_list")
    .select("file_path")
    .eq("organization_id", s.organization.id)
    .eq("id", id.toLowerCase())
    .is("archived_at", null)
    .maybeSingle();
  if (error) console.error("[documents] view read failed:", error.code, error.message);
  const path = (data as { file_path?: string } | null)?.file_path;
  if (!path) return notFound();
  const signed = await supabase.storage.from("load-documents").createSignedUrl(path, VIEW_URL_SECONDS);
  if (signed.error || !signed.data) {
    console.error("[documents] view sign failed:", signed.error?.message);
    return notFound();
  }
  return new Response(null, { status: 302, headers: { location: signed.data.signedUrl, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
