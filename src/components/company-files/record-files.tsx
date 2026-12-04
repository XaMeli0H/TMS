import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import type { SessionContext } from "@/lib/auth/session";
import { folderKeysFor } from "@/lib/company-files/access";
import { listRecordCompanyFiles } from "@/lib/company-files/queries";
import { todayIn } from "@/lib/format/datetime";
import type { CompanyFileLinkType } from "@/types/database";
import { CompanyFileRow } from "./file-row";

/**
 * "Company files" on a driver, truck, trailer or load card: the files of the
 * Files section linked to the record, in the folders the reader may see. View
 * only (a file is changed in Files); hidden without a folder right.
 */
export async function RecordFiles({ session, link }: { session: SessionContext; link: { type: CompanyFileLinkType; id: string } }): Promise<ReactNode> {
  const folders = folderKeysFor(session, "view");
  if (!session.organization || folders.length === 0) return null;
  const files = await listRecordCompanyFiles(session.organization.id, folders, link);
  return (
    <DetailSection title="Company files">
      {files.length === 0 ? (
        <p className="m-0 text-muted">No company files yet</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {files.map((f) => (
            <li key={f.id} className="border-t border-line pt-2.5 first:border-t-0 first:pt-0">
              <CompanyFileRow file={f} today={todayIn(session.timezone)} tz={session.displayTimezone} showFolder showLink={false} />
            </li>
          ))}
        </ul>
      )}
    </DetailSection>
  );
}
