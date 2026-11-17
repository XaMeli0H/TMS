import { DetailSection } from "@/components/masterdata/detail-blocks";
import { formatDayTime } from "@/lib/format/datetime";
import { eventZone, isRecordedLate, isStepBack, statusLabel } from "@/lib/loads/card";
import { BILLING_STATUSES } from "@/lib/loads/model";
import type { LoadEventView, LoadStatus, LoadStopView } from "@/types/database";

/** "At shipper", "Back to En route to receiver", "Billing: Ready to bill". */
export function eventTitle(e: LoadEventView): string {
  if (e.field === "billing_status") return `Billing: ${BILLING_STATUSES.find((b) => b.value === e.to_status)?.label ?? e.to_status}`;
  const label = statusLabel(e.to_status as LoadStatus);
  return isStepBack(e) ? `Back to ${label}` : label;
}

/**
 * The "Status history" section, newest first (as getLoadDetail reads it).
 * Each step at the time it happened, in the zone it was entered in (eventZone:
 * the stop it acted on; the first stop for "Assigned" and the start of the
 * trip, both stop times; otherwise `tz`, the reader's display zone: their
 * own zone, else the room's), with who recorded it as the view
 * names them; "recorded …" when it was entered more than 5 minutes later;
 * "(time confirmed)" after a too-fast step whose time was confirmed (decision
 * 12); then the note. With `zoneLabels` (the card shows more than one zone) every
 * time carries its zone's short name.
 */
export function LoadHistory({ events, stops, tz, zoneLabels = false }: { events: LoadEventView[]; stops: LoadStopView[]; tz: string; zoneLabels?: boolean }) {
  const opts = { zone: zoneLabels };
  if (events.length === 0) return null;
  return (
    <DetailSection title="Status history">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {events.map((e) => {
          const z = eventZone(stops, e, tz);
          const meta = [formatDayTime(e.occurred_at, z, undefined, opts), e.actor_name].filter(Boolean).join(" · ");
          return (
            <li key={e.id}>
              <span>{eventTitle(e)}</span>
              <span className="num text-muted">
                {` · ${meta}`}
                {isRecordedLate(e.occurred_at, e.recorded_at) ? ` · recorded ${formatDayTime(e.recorded_at, z, undefined, opts)}` : null}
                {e.time_confirmed === true ? " (time confirmed)" : null}
              </span>
              {e.note ? <span className="block whitespace-pre-wrap break-words text-secondary text-text2">{e.note}</span> : null}
            </li>
          );
        })}
      </ol>
    </DetailSection>
  );
}
