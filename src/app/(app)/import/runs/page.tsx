import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ImportHistory } from "@/components/imports/import-history";
import { TopBar } from "@/components/shell/top-bar";
import { Tabs } from "@/components/ui/tabs";
import { requireSession } from "@/lib/auth/guards";
import { listImportRuns, RUNS_PAGE } from "@/lib/imports/queries";
import { IMPORT_TABS, importSectionsFor } from "@/lib/imports/sections";

export const metadata: Metadata = { title: "History · Import · TMS" };

/** Undo writes back every record of an upload: as long as the apply may take. */
export const maxDuration = 300;

/**
 * Import › History (Phase 12): the room's applied uploads of the sections
 * this member may import (who, when, section, file, result), newest first,
 * 50 a page, with Undo for 30 days. Guarded like /import.
 */
export default async function ImportRunsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireSession();
  if (!s.organization) redirect("/no-room");
  const sections = importSectionsFor(s);
  if (sections.length === 0) notFound();
  const sp = await searchParams;
  const requested = typeof sp.page === "string" && /^\d{1,5}$/.test(sp.page) ? Math.max(1, Number(sp.page)) : 1;
  const { rows, total, page } = await listImportRuns(s.organization.id, sections, requested);
  return (
    <>
      <TopBar title="Import" />
      <Tabs items={IMPORT_TABS} active="history" label="Views" />
      <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
        <ImportHistory rows={rows} total={total} page={page} pageSize={RUNS_PAGE} tz={s.timezone} now={new Date().toISOString()} />
      </div>
    </>
  );
}
