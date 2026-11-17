import { hasModuleAccess } from "@/lib/auth/module-access";
import { requireSession } from "@/lib/auth/guards";
import { todayIn } from "@/lib/format/datetime";
import { readSectionRecords } from "@/lib/imports/records";
import { isImportSection, isMasterSection } from "@/lib/imports/sections";
import { buildSectionWorkbook } from "@/lib/imports/workbook";
import { createClient } from "@/lib/supabase/server";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });

/**
 * GET /import/<section>/download: "Download your data" (Phase 12). The live
 * records of the section in the active room as the xlsx people fill in and
 * upload back (src/lib/imports/workbook.ts). Needs the section's edit right,
 * like the rest of Import; anything else is a plain 404. The load history
 * (section loads) is a blank file: history is only added, never read back.
 */
export async function GET(_request: Request, ctx: { params: Promise<{ section: string }> }) {
  const s = await requireSession();
  const { section } = await ctx.params;
  if (!s.organization || !isImportSection(section) || !hasModuleAccess(s, section, "edit")) return notFound();
  let body: Buffer;
  try {
    const records = isMasterSection(section) ? await readSectionRecords({ supabase: await createClient(), organizationId: s.organization.id }, section, { liveOnly: true }) : [];
    body = await buildSectionWorkbook(section, records);
  } catch (e) {
    console.error("[imports] download failed:", e instanceof Error ? e.message : e);
    return new Response("We could not build the file. Try again.", { status: 500, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": XLSX,
      "Content-Disposition": `attachment; filename="${section === "loads" ? "loads-history" : section}-${todayIn(s.timezone)}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
