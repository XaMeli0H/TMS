import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ImportWizard } from "@/components/imports/import-wizard";
import { TopBar } from "@/components/shell/top-bar";
import { Tabs } from "@/components/ui/tabs";
import { requireSession } from "@/lib/auth/guards";
import { IMPORT_TABS, importSectionsFor, SECTION_LABELS } from "@/lib/imports/sections";

export const metadata: Metadata = { title: "Import · TMS" };

/** Reading, comparing and writing up to 5,000 rows takes longer than a page view: the actions on this page get five minutes. */
export const maxDuration = 300;

/**
 * Import (Phase 12): download a section's records, upload a filled file,
 * check the preview, apply. Not a module of its own: a member of the room
 * with the edit right of at least one importable section (trucks, trailers,
 * drivers, customers, places) sees it, and only those sections; everyone else
 * gets a 404. Each action checks its section again.
 */
export default async function ImportPage() {
  const s = await requireSession();
  if (!s.organization) redirect("/no-room");
  const sections = importSectionsFor(s);
  if (sections.length === 0) notFound();
  return (
    <>
      <TopBar title="Import" />
      <Tabs items={IMPORT_TABS} active="upload" label="Views" />
      <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
        <ImportWizard sections={sections.map((key) => ({ key, label: SECTION_LABELS[key] }))} />
      </div>
    </>
  );
}
