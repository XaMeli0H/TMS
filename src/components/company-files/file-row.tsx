import type { ReactNode } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { LINK_LABELS } from "@/lib/company-files/form";
import { folderLabel } from "@/lib/company-files/folders";
import { expiryState } from "@/lib/company-files/list";
import { formatFileSize } from "@/lib/documents/upload-plan";
import { formatDate, formatDayTime } from "@/lib/format/datetime";
import type { CompanyFileListRow } from "@/types/database";

const LINK_PATH = { driver: "/drivers", truck: "/trucks", trailer: "/trailers", load: "/loads" } as const;

/** One company file: name, where it is, its dates and link, who uploaded it, View; `tools` are the editor's buttons. `today` is the room's day. */
export function CompanyFileRow({ file, today, tz, showFolder, showLink = true, tools }: { file: CompanyFileListRow; today: string; tz: string; showFolder: boolean; showLink?: boolean; tools?: ReactNode }) {
  const expiry = expiryState(file.expires_on, today);
  const place = [showFolder ? folderLabel(file.folder_key) : null, file.category_name].filter(Boolean).join(" · ");
  const dates = [file.document_date ? `Document date ${formatDate(file.document_date)}` : null, file.expires_on ? `${expiry === "expired" ? "Expired" : "Expires"} ${formatDate(file.expires_on)}` : null].filter(Boolean).join(" · ");
  const link = showLink && file.link_type && file.link_id ? { href: `${LINK_PATH[file.link_type]}?id=${file.link_id}`, text: `${LINK_LABELS[file.link_type]} ${file.link_label ?? ""}`.trim() } : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 break-words">
          <b className="min-w-0 break-words">{file.name}</b>
          {expiry === "expired" ? <Pill tone="bad">Expired</Pill> : expiry === "soon" ? <Pill tone="warn">Expires soon</Pill> : null}
        </div>
        {place ? <div className="text-secondary text-text2">{place}</div> : null}
        {dates ? <div className="num text-secondary text-text2">{dates}</div> : null}
        {link ? (
          <Link href={link.href} className="text-secondary text-text2 underline-offset-2 hover:underline">
            {link.text}
          </Link>
        ) : null}
        {file.note ? <p className="m-0 whitespace-pre-line break-words text-secondary text-text2">{file.note}</p> : null}
        <div className="num text-secondary text-muted">{[file.uploaded_by_name ?? "Former member", formatDayTime(file.created_at, tz), formatFileSize(file.size_bytes)].join(" · ")}</div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <a href={`/files/company/${file.id}`} target="_blank" rel="noopener noreferrer" aria-label={`View ${file.name}`} className={buttonClass("secondary", "sm")}>
          View
        </a>
        {tools}
      </div>
    </div>
  );
}
