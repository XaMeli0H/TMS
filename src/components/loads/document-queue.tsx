import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { documentOffers, reviewClosed } from "@/lib/documents/card";
import { KIND_LABELS, SOURCE_LABELS } from "@/lib/documents/kinds";
import type { QueueRow } from "@/lib/documents/queue";
import { formatDayTime } from "@/lib/format/datetime";
import { DocumentActions } from "./document-forms";
import { documentViewHref } from "./load-documents";

const PAGER_LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text";
const PAGER_OFF = "inline-flex items-center gap-1 px-1 opacity-50";

/** "Office · Dana Whitfield", "Driver link". */
function source(d: QueueRow): string {
  return d.source === "office" ? `${SOURCE_LABELS.office} · ${d.uploaded_by_name ?? "Former member"}` : SOURCE_LABELS.driver_link;
}

/**
 * The Unconfirmed uploads queue (Phase 4, task 6): the room's pending
 * documents, newest first, a page at a time. Each row: the load (its number
 * opens the load card), the kind, the file name, the source, who and when;
 * View for everyone who sees the page, Accept and Reject (with a reason) for
 * accounting editors (`can.review`), the card's own forms and rules
 * (documentOffers; Remove stays on the card). Times in `tz`, the reader's display zone (their own, else the room's).
 *
 * A pending upload of a load that is already billed or paid can never be
 * accepted or rejected (document_review refuses: the invoice was built on the
 * documents as they stood). Such rows are listed last on the page under
 * "Cannot be reviewed: the load is billed", with what can still be done (QA
 * ops): they leave the queue when removed on the load card.
 */
export function DocumentQueue(p: { rows: QueueRow[]; total: number; page: number; pageCount: number; can: { review: boolean }; tz: string; pathname: string }) {
  const { rows, total, page, pageCount, can, tz, pathname } = p;
  if (total === 0) return <EmptyState title="No unconfirmed uploads" body="Files uploaded from the office or by drivers wait here until accounting accepts or rejects them." />;
  const returnTo = page > 1 ? `${pathname}?page=${page}` : pathname;
  const href = (n: number) => (n > 1 ? `${pathname}?page=${n}` : pathname);
  const now = new Date();
  // Reviewable rows first; a billed load's pending uploads in their own group (see above).
  const open = rows.filter((d) => !d.load || !reviewClosed(d.load));
  const closed = rows.filter((d) => d.load && reviewClosed(d.load));
  const rowOf = (d: QueueRow) => {
    const offers = d.load ? documentOffers(d, d.load, { edit: false, review: can.review }) : { accept: false, reject: false, remove: false };
    return (
      <tr key={d.id} className="align-top">
        <td className="num whitespace-nowrap border-b border-line px-[18px] py-2">
          {d.load ? (
            <Link href={`/loads?id=${d.load.id}`} className="font-semibold text-text underline-offset-2 hover:underline">
              {d.load.load_number}
            </Link>
          ) : (
            <span className="text-muted">Archived load</span>
          )}
        </td>
        <td className="whitespace-nowrap border-b border-line px-2 py-2">{KIND_LABELS[d.kind]}</td>
        <td className="max-w-[280px] break-words border-b border-line px-2 py-2">{d.original_name}</td>
        <td className="border-b border-line px-2 py-2 text-text2">{source(d)}</td>
        <td className="num whitespace-nowrap border-b border-line px-2 py-2 text-text2">{formatDayTime(d.created_at, tz, now)}</td>
        <td className="border-b border-line px-[18px] py-2">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <a href={documentViewHref(d.id)} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
              View
            </a>
            {offers.accept || offers.reject ? <DocumentActions key={`${d.id}:${d.updated_at}`} doc={{ id: d.id, updated_at: d.updated_at, original_name: d.original_name }} offers={offers} returnTo={returnTo} /> : null}
          </div>
        </td>
      </tr>
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 bg-panel">
            <tr className="text-label uppercase tracking-[.06em] text-muted">
              <th scope="col" className="border-b border-line px-[18px] py-2 font-normal">Load</th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal">Kind</th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal">File</th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal">Source</th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal">Uploaded</th>
              <th scope="col" className="border-b border-line px-[18px] py-2 font-normal">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {open.map(rowOf)}
            {closed.length > 0 ? (
              <tr data-queue-billed>
                <th scope="colgroup" colSpan={6} className="border-b border-line px-[18px] pt-4 pb-2 text-left font-normal">
                  <span className="block font-semibold text-text">Cannot be reviewed: the load is billed</span>
                  <span className="block text-secondary text-muted">An invoice was built on these loads&apos; documents. Remove a file on its load card if it is not needed.</span>
                </th>
              </tr>
            ) : null}
            {closed.map(rowOf)}
          </tbody>
        </table>
      </div>
      <div className="num flex items-center gap-5 border-t border-line px-[18px] py-2 text-muted">
        <span>{total === 1 ? "1 upload" : `${total} uploads`}</span>
        <nav aria-label="Pages" className="ml-auto flex items-center gap-3">
          <span>
            Page {page} of {pageCount}
          </span>
          {page > 1 ? (
            <Link href={href(page - 1)} rel="prev" className={PAGER_LINK}>
              <Icon name="chevron-left" />
              Previous
            </Link>
          ) : (
            <span aria-disabled="true" className={PAGER_OFF}>
              <Icon name="chevron-left" />
              Previous
            </span>
          )}
          {page < pageCount ? (
            <Link href={href(page + 1)} rel="next" className={PAGER_LINK}>
              Next
              <Icon name="chevron-right" />
            </Link>
          ) : (
            <span aria-disabled="true" className={PAGER_OFF}>
              Next
              <Icon name="chevron-right" />
            </span>
          )}
        </nav>
      </div>
    </div>
  );
}
