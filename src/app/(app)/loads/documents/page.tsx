import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DocumentQueue } from "@/components/loads/document-queue";
import { TopBar } from "@/components/shell/top-bar";
import { deniedPath, requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { canSeeDocumentQueue } from "@/lib/documents/queue-access";
import { getPendingDocuments, queuePageParam } from "@/lib/documents/queue";

export const metadata: Metadata = { title: "Unconfirmed uploads · TMS" };

const PATHNAME = "/loads/documents";

/**
 * Unconfirmed uploads (Phase 4, task 6): the room's pending documents, for
 * people who see loads and accounting, and since decision 14 (2026-11-17) for
 * dispatchers (loads edit) read only (the menu item under Loads). Guarded at
 * view: loads view (the documents are a load's), then canSeeDocumentQueue;
 * Accept and Reject show for accounting edit only, and their actions still
 * require it. Every read is bound to the active
 * room (getPendingDocuments).
 */
export default async function UnconfirmedUploadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("loads", "view");
  if (!canSeeDocumentQueue(session)) redirect(deniedPath(session, "accounting"));
  const sp = await searchParams;
  const queue = await getPendingDocuments(session.organization.id, queuePageParam(sp.page));
  return (
    <>
      <TopBar title="Unconfirmed uploads" />
      <DocumentQueue {...queue} can={{ review: hasModuleAccess(session, "accounting", "edit") }} tz={session.displayTimezone} pathname={PATHNAME} />
    </>
  );
}
