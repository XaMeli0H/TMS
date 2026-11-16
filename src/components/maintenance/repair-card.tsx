import Link from "next/link";
import type { ReactNode } from "react";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { formatMiles } from "@/lib/format/distance";
import { formatDate, formatDayTime } from "@/lib/format/datetime";
import { formatCents } from "@/lib/format/money";
import { repairKindLabel, repairStatusLabel, repairUrgencyLabel, unitLabel } from "@/lib/maintenance/model";
import { daysInWork } from "@/lib/maintenance/screen";
import type { RepairOrderEventView, RepairOrderListRow, RepairStatus, RepairUrgency } from "@/types/database";
import { RepairActions } from "./repair-actions";
import { ClampedText } from "@/components/ui/clamped-text";

const dash = (v: ReactNode) => (v === null || v === undefined || v === "" ? <span className="text-muted">—</span> : v);
const cost = (c: number | null) => (c === null ? null : formatCents(c));

/** The state as a pill: in service warns, completed is ok, cancelled is neutral. */
export function RepairStatusPill({ status }: { status: RepairStatus }) {
  const tone = status === "in_service" ? "warn" : status === "completed" ? "ok" : "neutral";
  return <Pill tone={tone}>{repairStatusLabel(status)}</Pill>;
}

/** Urgent stands out; low and normal are plain words. */
export function UrgencyLabel({ urgency }: { urgency: RepairUrgency }) {
  return urgency === "urgent" ? <Pill tone="bad">Urgent</Pill> : <span className="text-text2">{repairUrgencyLabel(urgency)}</span>;
}

/** "Scheduled", "Back to Scheduled", "Cancelled". */
export function repairEventTitle(e: RepairOrderEventView): string {
  const label = repairStatusLabel(e.to_status);
  if (e.from_status === null) return label;
  const order: RepairStatus[] = ["reported", "scheduled", "in_service", "completed"];
  const isBack = e.to_status !== "cancelled" && order.indexOf(e.to_status) < order.indexOf(e.from_status);
  return isBack ? `Back to ${label}` : label;
}

/**
 * A repair order's card on /maintenance (`?id=`): what it is, the unit, the
 * days and costs, the state controls (maintenance edit: `canEdit`) and the
 * history, newest first. `unitHref` opens the unit's own card when the
 * person may view trucks (trailers). `today` is the room's day; `tz` is
 * the reader's display zone, for the history's times.
 */
export function RepairCard({
  r,
  events,
  canEdit,
  closeHref,
  editHref,
  unitHref,
  today,
  tz,
}: {
  r: RepairOrderListRow;
  events: RepairOrderEventView[];
  canEdit: boolean;
  closeHref: string;
  editHref: string;
  unitHref: string | null;
  today: string;
  tz: string;
}) {
  const days = daysInWork(r, today);
  const unit = unitLabel(r.unit_type, r.unit_number);
  return (
    <DetailPanel
      key={r.id}
      title={
        <>
          <span className="truncate">{r.ro_number}</span>
          <RepairStatusPill status={r.status} />
        </>
      }
      closeHref={closeHref}
      footer={
        canEdit && r.status !== "cancelled" ? (
          <Link href={editHref} scroll={false} className={buttonClass("secondary")}>
            Edit
          </Link>
        ) : undefined
      }
    >
      <ClampedText text={r.problem} />
      <DetailSection title="Details">
        <KeyValues
          rows={[
            { label: "Unit", value: unitHref ? <Link href={unitHref} className="underline-offset-2 hover:underline">{unit}</Link> : unit },
            { label: "Kind", value: repairKindLabel(r.kind) },
            { label: "Urgency", value: <UrgencyLabel urgency={r.urgency} /> },
            { label: "Reported", value: [formatDate(r.reported_on), r.reported_by].filter(Boolean).join(" · ") },
            { label: "Vendor", value: dash(r.vendor) },
            { label: "Planned", value: dash(r.scheduled_on ? formatDate(r.scheduled_on) : null) },
            ...(r.completed_on ? [{ label: "Completed", value: formatDate(r.completed_on) }] : []),
            { label: "Days in work", value: dash(days === null ? null : String(days)) },
            ...(r.unit_type === "truck" ? [{ label: "Odometer", value: dash(r.odometer_mi === null ? null : `${formatMiles(r.odometer_mi)} mi`) }] : []),
          ]}
        />
      </DetailSection>
      <DetailSection title="Cost">
        <KeyValues
          rows={[
            { label: "Parts", value: dash(cost(r.parts_cents)) },
            { label: "Labor", value: dash(cost(r.labor_cents)) },
            { label: "Total", value: dash(cost(r.total_cents)) },
            { label: "Vendor invoice", value: dash(r.vendor_invoice_number) },
          ]}
        />
      </DetailSection>
      {canEdit && r.status !== "cancelled" ? (
        <DetailSection title="Next">
          {r.status === "reported" && r.scheduled_on === null ? <p className="m-0 mb-1.5 text-secondary text-muted">Add a planned date with Edit to schedule it.</p> : null}
          <RepairActions key={`${r.id}:${r.updated_at}`} r={r} today={today} />
        </DetailSection>
      ) : null}
      {r.notes ? (
        <DetailSection title="Notes">
          <ClampedText text={r.notes} className="text-text2" />
        </DetailSection>
      ) : null}
      {events.length > 0 ? (
        <DetailSection title="History">
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {events.map((e) => (
              <li key={e.id}>
                <span>{repairEventTitle(e)}</span>
                <span className="num text-muted">{` · ${[formatDayTime(e.occurred_at, tz), e.actor_name].filter(Boolean).join(" · ")}`}</span>
                {e.note ? <span className="block whitespace-pre-wrap break-words text-secondary text-text2">{e.note}</span> : null}
              </li>
            ))}
          </ol>
        </DetailSection>
      ) : null}
    </DetailPanel>
  );
}
