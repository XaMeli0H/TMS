import Link from "next/link";
import type { ReactNode } from "react";
import { ArchiveButton } from "@/components/masterdata/archive-button";
import { ArchiveDialog } from "@/components/masterdata/archive-dialog";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import type { DetailCtx, FormCtx } from "@/components/masterdata/master-list-page";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { reopenAccident, setAccidentArchived } from "@/lib/actions/safety";
import { getSessionContext } from "@/lib/auth/session";
import { formatDateTime, utcToZonedLocal } from "@/lib/format/datetime";
import { zoneLabel } from "@/lib/loads/form-model";
import { formatCents } from "@/lib/format/money";
import { ACCIDENT_FIELDS, ACCIDENT_STATUSES, ACCIDENTS_TABLE, preventableText, severityText } from "@/lib/safety/model";
import { getAccident, listCrewOptions } from "@/lib/safety/queries";
import { accidentPlace } from "./accident-columns";
import { AccidentForm } from "./accident-form";
import { ActionButton } from "./action-button";
import { CloseAccidentDialog } from "./close-accident-dialog";

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);
const yesNo = (v: boolean) => (v ? "Yes" : "No");
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** "Accident on Fri 11/13 21:30". */
const accidentTitle = (occurredAt: string, tz: string) => `Accident on ${formatDateTime(occurredAt, tz)}`;

/**
 * An accident's DetailPanel for `?id=`: who and what (links to the driver,
 * unit and load cards), the outcome, notes and the change history. Safety
 * edit: Edit, Close (with a note) and Archive on an open accident; Reopen on
 * a closed one; Restore on an archived one.
 */
export async function renderAccidentDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const a = await getAccident(c.organizationId, id);
  if (!a) return null;
  const archived = a.archived_at !== null;
  const open = a.status === "open";
  const closing = c.canEdit && open && !archived && first(c.searchParams.close) === "1";
  const archiving = c.canEdit && !archived && first(c.searchParams.archive) === "1";
  const title = accidentTitle(a.occurred_at, c.tz);
  const place = accidentPlace(a);
  return (
    <>
      <DetailPanel
        key={a.id}
        title={
          <>
            <span className="truncate">{title}</span>
            {archived ? <Pill tone="neutral">Archived</Pill> : null}
          </>
        }
        closeHref={c.closeHref}
        footer={
          c.canEdit ? (
            archived ? (
              <ArchiveButton id={a.id} archived action={setAccidentArchived.bind(null, c.organizationId)} />
            ) : (
              <>
                {open ? (
                  <>
                    <Link href={c.href({ edit: a.id, new: null, close: null, archive: null })} scroll={false} className={buttonClass("primary")}>
                      Edit
                    </Link>
                    <Link href={c.href({ close: "1", archive: null })} scroll={false} className={buttonClass("secondary")}>
                      Close accident
                    </Link>
                  </>
                ) : (
                  <ActionButton label="Reopen" pendingLabel="Reopening" action={reopenAccident.bind(null, c.organizationId, a.id)} />
                )}
                <Link href={c.href({ archive: "1", close: null })} scroll={false} className={buttonClass("danger")}>
                  Archive
                </Link>
              </>
            )
          ) : undefined
        }
      >
        <p className="m-0 flex items-center gap-2 text-text2">
          <StatusLabel value={a.status} options={ACCIDENT_STATUSES} />
          <span>· {severityText(a.severity)}</span>
          {place ? <span>· {place}</span> : null}
        </p>
        <DetailSection title="What happened">
          <p className="m-0 whitespace-pre-wrap break-words">{a.description}</p>
        </DetailSection>
        <DetailSection title="Involved">
          <KeyValues
            rows={[
              { label: ACCIDENT_FIELDS.driver_id.label, value: dash(a.driver_id ? <Link href={`/drivers?id=${a.driver_id}`}>{a.driver_name ?? "Driver"}</Link> : null) },
              { label: ACCIDENT_FIELDS.truck_id.label, value: dash(a.truck_id ? <Link href={`/trucks?id=${a.truck_id}`}>{a.truck_unit ?? "Truck"}</Link> : null) },
              { label: ACCIDENT_FIELDS.trailer_id.label, value: dash(a.trailer_id ? <Link href={`/trailers?id=${a.trailer_id}`}>{a.trailer_unit ?? "Trailer"}</Link> : null) },
              { label: ACCIDENT_FIELDS.load_id.label, value: dash(a.load_id ? <Link href={`/loads?tab=all&id=${a.load_id}`}>{a.load_number ?? "Load"}</Link> : null) },
            ]}
          />
        </DetailSection>
        <DetailSection title="Outcome">
          <KeyValues
            rows={[
              { label: ACCIDENT_FIELDS.dot_recordable.label, value: yesNo(a.dot_recordable) },
              { label: ACCIDENT_FIELDS.injuries.label, value: String(a.injuries) },
              { label: ACCIDENT_FIELDS.fatalities.label, value: String(a.fatalities) },
              { label: ACCIDENT_FIELDS.tow_away.label, value: yesNo(a.tow_away) },
              { label: ACCIDENT_FIELDS.citation_issued.label, value: yesNo(a.citation_issued) },
              { label: ACCIDENT_FIELDS.preventable.label, value: preventableText(a.preventable) },
              { label: ACCIDENT_FIELDS.damage_estimate_cents.label, value: dash(a.damage_estimate_cents === null ? null : formatCents(a.damage_estimate_cents)) },
              ...(a.closed_at ? [{ label: ACCIDENT_FIELDS.closed_at.label, value: formatDateTime(a.closed_at, c.tz) }] : []),
            ]}
          />
        </DetailSection>
        {a.closing_note ? (
          <DetailSection title="Closing note">
            <p className="m-0 whitespace-pre-wrap break-words text-text2">{a.closing_note}</p>
          </DetailSection>
        ) : null}
        {a.notes ? (
          <DetailSection title="Notes">
            <p className="m-0 whitespace-pre-wrap break-words text-text2">{a.notes}</p>
          </DetailSection>
        ) : null}
        <AuditFeed organizationId={c.organizationId} entityType={ACCIDENTS_TABLE.entityType} entityId={a.id} tz={c.tz} fields={ACCIDENT_FIELDS} />
      </DetailPanel>
      {closing ? (
        <CloseAccidentDialog key={`close-${a.updated_at}`} id={a.id} updatedAt={a.updated_at} title={`Close ${title.charAt(0).toLowerCase()}${title.slice(1)}`} closeHref={c.href({ close: null })} returnTo={c.href({ close: null, tab: "closed" })} />
      ) : null}
      {archiving ? (
        <ArchiveDialog
          key={`archive-${a.id}`}
          id={a.id}
          title={`Archive ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
          consequence="It leaves the open and closed lists. Restore brings it back."
          refusal={null}
          action={setAccidentArchived.bind(null, c.organizationId)}
          closeHref={c.href({ archive: null })}
        />
      ) : null}
    </>
  );
}

/** The create/edit dialog with the room's live crew; an edit of an accident that is gone, archived or closed renders nothing. */
export async function renderAccidentForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  const session = await getSessionContext();
  const tz = session?.timezone ?? "America/Chicago";
  const [row, crew] = await Promise.all([mode.kind === "edit" ? getAccident(c.organizationId, mode.id) : Promise.resolve(null), listCrewOptions(c.organizationId)]);
  if (mode.kind === "edit" && (!row || row.archived_at !== null || row.status !== "open")) return null;
  const now = new Date();
  return (
    <AccidentForm
      row={row}
      occurredLocal={row ? utcToZonedLocal(row.occurred_at, tz) : ""}
      zone={zoneLabel(tz)}
      maxLocal={utcToZonedLocal(now.toISOString(), tz)}
      closeHref={c.closeHref}
      crew={crew}
    />
  );
}
