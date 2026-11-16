import { hasModuleAccess } from "@/lib/auth/module-access";
import { requireSession } from "@/lib/auth/guards";
import { signImportFile } from "@/lib/documents/imports";
import { getVisibleRun } from "@/lib/imports/queries";
import { isImportSection } from "@/lib/imports/sections";
import { isUuid } from "@/lib/shell/choices";

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });

/**
 * GET /import/runs/<id>/file: the file of an upload (Phase 12), for a member
 * with the edit right of its section in the active room. The run is read as
 * the user (RLS: that right) and bound to the room; the browser is then sent
 * to a signed address valid for a minute (the bucket has no client policy).
 * Anything else, a removed file included, is a plain 404.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await requireSession();
  const { id } = await ctx.params;
  if (!s.organization || !isUuid(id)) return notFound();
  const organizationId = s.organization.id;
  const run = await getVisibleRun(organizationId, id.toLowerCase());
  if (!run || !isImportSection(run.section) || !hasModuleAccess(s, run.section, "edit")) return notFound();
  const url = await signImportFile(organizationId, run);
  if (!url) return notFound();
  return new Response(null, { status: 302, headers: { location: url, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
