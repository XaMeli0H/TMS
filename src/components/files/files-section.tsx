import type { ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { buttonClass } from "@/components/ui/button";
import {
  archiveAccidentFile,
  archiveCompanyFile,
  archiveTrailerFile,
  archiveTruckFile,
  confirmAccidentFileUpload,
  confirmCompanyFileUpload,
  confirmTrailerFileUpload,
  confirmTruckFileUpload,
  startAccidentFileUpload,
  startCompanyFileUpload,
  startTrailerFileUpload,
  startTruckFileUpload,
} from "@/lib/actions/room-files";
import { ROOM_FILE_KIND_LABELS, ROOM_FILE_KINDS } from "@/lib/documents/room-file-kinds";
import type { RoomFileOwner } from "@/lib/documents/room-file-paths";
import { listRoomFiles } from "@/lib/documents/room-file-queries";
import { formatFileSize } from "@/lib/documents/upload-plan";
import { formatDayTime } from "@/lib/format/datetime";
import type { RoomFileListRow } from "@/types/database";
import { FileRemove, FileUpload } from "./file-forms";

const ACTIONS = {
  truck: { start: startTruckFileUpload, confirm: confirmTruckFileUpload, archive: archiveTruckFile },
  trailer: { start: startTrailerFileUpload, confirm: confirmTrailerFileUpload, archive: archiveTrailerFile },
  accident: { start: startAccidentFileUpload, confirm: confirmAccidentFileUpload, archive: archiveAccidentFile },
  company: { start: startCompanyFileUpload, confirm: confirmCompanyFileUpload, archive: archiveCompanyFile },
} as const;

/** "Dana Whitfield · Sat 11/14 15:54 · 1.4 MB"; an uploader whose account is gone reads "Former member". */
function byline(f: RoomFileListRow, tz: string): string {
  return [f.uploaded_by_name ?? "Former member", formatDayTime(f.created_at, tz), formatFileSize(f.size_bytes)].filter(Boolean).join(" · ");
}

/**
 * The Files section of a truck, trailer, accident or the company's card: the
 * owner's live files newest first (kind, name, who and when, size, View in a
 * new tab). With `canEdit` (the owner's module edit right and a live owner)
 * each row has Remove and the section ends with the upload form. Times read in `tz`.
 */
export async function FilesSection(p: { organizationId: string; owner: RoomFileOwner; canEdit: boolean; tz: string; returnTo: string }): Promise<ReactNode> {
  const files = await listRoomFiles(p.organizationId, p.owner);
  const actions = ACTIONS[p.owner.type];
  return (
    <DetailSection title="Files">
      {files.length === 0 ? (
        <p className="m-0 text-muted">No files yet</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {files.map((f) => (
            <li key={f.id} className="flex flex-col gap-1.5 border-t border-line pt-2.5 first:border-t-0 first:pt-0">
              <div className="min-w-0">
                <div className="break-words">
                  <b>{ROOM_FILE_KIND_LABELS[f.kind]}</b> · {f.original_name}
                </div>
                <div className="num text-secondary text-muted">{byline(f, p.tz)}</div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Named with the file, as Remove is: a screen reader's list of links tells the rows apart. */}
                <a href={`/files/${f.id}`} target="_blank" rel="noopener noreferrer" aria-label={`View ${f.original_name}`} className={buttonClass("secondary", "sm")}>
                  View
                </a>
                {p.canEdit ? <FileRemove key={`${f.id}:${f.updated_at}`} file={{ id: f.id, updated_at: f.updated_at, original_name: f.original_name }} archive={actions.archive} returnTo={p.returnTo} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {p.canEdit ? <FileUpload ownerId={p.owner.id} kinds={ROOM_FILE_KINDS[p.owner.type]} start={actions.start} confirm={actions.confirm} returnTo={p.returnTo} /> : null}
    </DetailSection>
  );
}
