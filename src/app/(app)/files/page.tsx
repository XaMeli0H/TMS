import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FilesScreen } from "@/components/company-files/files-screen";
import { TopBar } from "@/components/shell/top-bar";
import { deniedPath, requireSession } from "@/lib/auth/guards";
import { canSeeFiles, folderKeysFor, linkTypesFor } from "@/lib/company-files/access";
import { orderedFolders } from "@/lib/company-files/folders";
import { companyFilesUsage, listCompanyCategories, listCompanyFiles, listCompanyFolderOrder } from "@/lib/company-files/queries";
import { parseFilesView } from "@/lib/company-files/url";
import { todayIn } from "@/lib/format/datetime";

export const metadata: Metadata = { title: "Files · TMS" };

/**
 * The Files section (migration 0048): the room's company papers in fixed
 * folders. Opens for whoever may view Safety or Accounting (canSeeFiles), each
 * seeing only their folders; editing needs that module's edit right. Every
 * read is bound to the active room and the visible folders.
 */
export default async function FilesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  if (!session.organization || !canSeeFiles(session)) redirect(deniedPath(session, "safety"));
  const org = session.organization.id;
  const visible = folderKeysFor(session, "view");
  const asked = parseFilesView(await searchParams, visible);
  const [order, categories, usageBytes] = await Promise.all([listCompanyFolderOrder(org), listCompanyCategories(org, visible), companyFilesUsage(org)]);
  // A category of another folder, or one archived since, reads as none.
  const view = categories.some((c) => c.id === asked.category && c.folder_key === asked.folder) ? asked : { ...asked, category: null };
  const files = await listCompanyFiles(org, view.folder ? [view.folder] : visible, { category: view.category, q: view.q, page: view.page });
  return (
    <>
      <TopBar title="Files" />
      <FilesScreen
        view={{ ...view, page: files.page }}
        folders={orderedFolders(visible, order)}
        editable={folderKeysFor(session, "edit")}
        categories={categories}
        files={files}
        usageBytes={usageBytes}
        linkTypes={linkTypesFor(session)}
        today={todayIn(session.timezone)}
        tz={session.displayTimezone}
      />
    </>
  );
}
