import { DetailSection } from "@/components/masterdata/detail-blocks";
import { StatusLabel } from "@/components/masterdata/status-label";
import { buttonClass } from "@/components/ui/button";
import { documentOffers, driverLinkOffers, driverLinkState, filesCount, podLine, REVIEW_STATUS_OPTIONS, type DriverLinkState } from "@/lib/documents/card";
import { KIND_LABELS, SOURCE_LABELS } from "@/lib/documents/kinds";
import { formatFileSize } from "@/lib/documents/upload-plan";
import { formatDayTime } from "@/lib/format/datetime";
import type { BillingStatus, LoadDocumentView, LoadStatus, LoadUploadLink } from "@/types/database";
import { DocumentActions, DocumentUpload, PermitExpiry } from "./document-forms";
import { DriverLinkControls } from "./driver-link";

/** The address that opens a document in a new tab (a 60-second signed link behind the room check). */
export const documentViewHref = (id: string) => `/loads/documents/${id}/file`;

/** "Office · Dana Whitfield · Sat 11/14 15:54 · 1.2 MB"; a driver link upload has no person: "Driver link · …". */
function byline(d: LoadDocumentView, tz: string, zoneLabels: boolean): string {
  const who = d.source === "office" ? (d.uploaded_by_name ?? "Former member") : null;
  return [SOURCE_LABELS[d.source], who, formatDayTime(d.created_at, tz, undefined, { zone: zoneLabels }), formatFileSize(d.size_bytes)].filter(Boolean).join(" · ");
}

/** The card's line about the driver upload link (Phase 4, task 5). */
export function driverLinkLine(state: DriverLinkState, tz: string, now: Date, zoneLabels = false): string {
  const at = (iso: string) => formatDayTime(iso, tz, now, { zone: zoneLabels });
  switch (state.state) {
    case "none":
      return "No driver upload link";
    case "active":
      return `Driver upload link active until ${at(state.expiresAt)} · ${filesCount(state.files)}`;
    case "inactive":
      if (state.reason === "expired") return `Driver upload link expired ${at(state.expiresAt)} · ${filesCount(state.files)}`;
      if (state.reason === "full") return `Driver upload link full · ${filesCount(state.files)}`;
      return `Driver upload link closed with the load · ${filesCount(state.files)}`;
  }
}

/**
 * The load card's Documents section (Phase 4): every live document, newest
 * first, with its kind, file name, source, who uploaded it and when, its
 * review status and a rejection's reason; View for everyone who sees the card;
 * Accept and Reject for accounting editors, Remove and Upload for loads
 * editors (documentOffers). A delivered load without an accepted POD says so
 * on top. Times read in `tz`, the reader's display zone (their own, else the room's). Below the list, the driver
 * upload link (Phase 4, task 5): its state for everyone who sees the card
 * (when there is one), and for loads editors "Copy driver upload link" and
 * Revoke (DriverLinkControls).
 */
export function LoadDocuments(p: {
  load: { id: string; status: LoadStatus; billing_status: BillingStatus; archived_at: string | null };
  documents: LoadDocumentView[];
  uploadLink?: LoadUploadLink | null;
  can: { edit: boolean; review: boolean };
  tz: string;
  returnTo: string;
  zoneLabels?: boolean;
}) {
  const { load, documents, can, tz, returnTo, zoneLabels = false } = p;
  const line = podLine(load, documents);
  const now = new Date();
  const link = driverLinkState(p.uploadLink ?? null, load, now);
  const linkOffers = driverLinkOffers(link, load, can.edit);
  const showLink = can.edit || link.state !== "none";
  return (
    <DetailSection title="Documents">
      {line ? <p className="m-0 mb-1.5 font-semibold text-warn">{line}</p> : null}
      {documents.length === 0 ? (
        <p className="m-0 text-muted">No documents yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {documents.map((d) => {
            const offers = documentOffers(d, load, can);
            return (
              <li key={d.id} className="flex flex-col gap-1.5 border-t border-line pt-2.5 first:border-t-0 first:pt-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="break-words">
                      <b>{KIND_LABELS[d.kind]}</b> · {d.original_name}
                    </div>
                    <div className="num text-secondary text-muted">{byline(d, tz, zoneLabels)}</div>
                  </div>
                  <span className="flex-none text-secondary">
                    <StatusLabel value={d.review_status} options={REVIEW_STATUS_OPTIONS} />
                  </span>
                </div>
                {d.kind === "permit" ? (
                  <PermitExpiry key={`${d.id}:${d.updated_at}`} doc={{ id: d.id, updated_at: d.updated_at, expires_on: d.expires_on }} canEdit={can.edit && !d.archived_at && !load.archived_at} returnTo={returnTo} />
                ) : null}
                {d.review_status === "rejected" && d.review_note ? <p className="m-0 break-words text-secondary text-text2">Reason: {d.review_note}</p> : null}
                <div className="flex flex-wrap items-center gap-1.5">
                  <a href={documentViewHref(d.id)} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
                    View
                  </a>
                  {offers.accept || offers.reject || offers.remove ? <DocumentActions key={`${d.id}:${d.updated_at}`} doc={{ id: d.id, updated_at: d.updated_at, original_name: d.original_name }} offers={offers} returnTo={returnTo} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {can.edit ? <DocumentUpload loadId={load.id} returnTo={returnTo} /> : null}
      {showLink ? (
        <div className="mt-2.5 flex flex-col gap-2 border-t border-line pt-2.5" aria-label="Driver upload link" role="group">
          <p className="num m-0 text-secondary text-text2">{driverLinkLine(link, tz, now, zoneLabels)}</p>
          {linkOffers.issue || linkOffers.revoke ? (
            <DriverLinkControls loadId={load.id} linkId={link.state === "none" ? null : (p.uploadLink?.id ?? null)} offers={linkOffers} returnTo={returnTo} />
          ) : null}
        </div>
      ) : null}
    </DetailSection>
  );
}
