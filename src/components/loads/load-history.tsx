import { DetailSection } from "@/components/masterdata/detail-blocks";
import { formatDayTime } from "@/lib/format/datetime";
import { isRecordedLate, isStepBack, statusLabel } from "@/lib/loads/card";
import { BILLING_STATUSES } from "@/lib/loads/model";
import type { LoadEventView, LoadStopView } from "@/types/database";

/** "At shipper", "Back to En route to receiver", "Billing: Ready to bill". */
export function eventTitle(e: LoadEventView): string {
  if (e.field === "billing_status") return `Billing: ${BILLING_STATUSES.find((b) => b.value === e.to_status)?.label ?? e.to_status}`;
  const label = statusLabel(e.to_status);
  return isStepBack(e) ? `Back to ${label}` : label;
}

/**
 * The "Status history" section, newest first (as getLoadDetail reads it).
 * Each step at the time it happened, in the zone of the stop it acted on (the
 * room's zone for steps without a stop), with who recorded it as the view
 * names them; "recorded …" when it was entered more than 5 minutes later;
 * then the note.
 */
export function LoadHistory({ events, stops, tz }: { events: LoadEventView[]; stops: LoadStopView[]; tz: string }) {
  if (events.length === 0) return null;
  const zoneOf = (e: LoadEventView) => (e.stop_id ? stops.find((s) => s.id === e.stop_id)?.place_timezone : undefined) ?? tz;
  return (
    <DetailSection title="Status history">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {events.map((e) => {
          const z = zoneOf(e);
          const meta = [formatDayTime(e.occurred_at, z), e.actor_name].filter(Boolean).join(" · ");
          return (
            <li key={e.id}>
              <span>{eventTitle(e)}</span>
              <span className="num text-muted">
                {` · ${meta}`}
                {isRecordedLate(e.occurred_at, e.recorded_at) ? ` · recorded ${formatDayTime(e.recorded_at, z)}` : null}
              </span>
              {e.note ? <span className="block whitespace-pre-wrap break-words text-secondary text-text2">{e.note}</span> : null}
            </li>
          );
        })}
      </ol>
    </DetailSection>
  );
}
