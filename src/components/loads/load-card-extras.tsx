import type { ReactNode } from "react";
import { RecordFiles } from "@/components/company-files/record-files";
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { SessionContext } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/format/datetime";
import { listLoadComments } from "@/lib/loads/comment-queries";
import { canEditComment, canRemoveComment } from "@/lib/loads/comments";
import { isOrgAdmin } from "@/lib/rights/access";
import { LoadComments } from "./load-comments";

/**
 * What every page that opens a load card adds to it: the company files linked
 * to the load, and its comments (loads edit writes them, never on an archived
 * load). The buttons follow the database's rules at `now`.
 */
export async function loadCardExtras(session: SessionContext, load: { id: string; archived_at: string | null }, now: Date): Promise<{ companyFiles: ReactNode; comments: ReactNode }> {
  const rows = session.organization ? await listLoadComments(session.organization.id, load.id) : [];
  const isAdmin = session.isPlatformAdmin || (session.member !== null && isOrgAdmin(session.member));
  return {
    companyFiles: <RecordFiles session={session} link={{ type: "load", id: load.id }} />,
    comments: (
      <LoadComments
        loadId={load.id}
        write={load.archived_at === null && hasModuleAccess(session, "loads", "edit")}
        comments={rows.map((c) => ({
          id: c.id,
          body: c.body,
          author: c.author_name ?? "Unknown user",
          at: formatDateTime(c.created_at, session.displayTimezone, now),
          edited: c.edited_at !== null,
          updatedAt: c.updated_at,
          canEdit: canEditComment(c, session.userId, now),
          canRemove: canRemoveComment(c, session.userId, isAdmin, now),
        }))}
      />
    ),
  };
}
