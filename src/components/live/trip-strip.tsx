import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import type { StopEstimate } from "@/lib/dispatch/eta";
import { tripStrip } from "@/lib/dispatch/trip";

const TONE = { ok: "text-ok", warn: "text-warn", bad: "text-bad font-[650]", idle: "text-muted" } as const;

function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <small className="block text-label uppercase tracking-[.06em] text-muted">{label}</small>
      {children}
    </div>
  );
}

/**
 * The selected load's trip strip over the map (the mockup's `.trip`): miles
 * to the stop it names ("To Memphis, TN"; the next stop's leg once the truck
 * is at the current stop with stops ahead), driving time, the rest the 11-hour clock forces, and the ETA against
 * the appointment: the appointment in the current stop's zone, the ETA in
 * the reader's display zone (`etaTz`). Without an estimate the
 * reason replaces the ETA; an assumed clock is said in a muted note.
 * `zoneLabels`: the open card's decision (cardShowsZones), so the strip and
 * the card name zones alike (R-3).
 */
export function TripStrip({
  estimate,
  stopTz,
  stopName = null,
  etaTz,
  zoneLabels = false,
}: {
  estimate: StopEstimate;
  stopTz: string;
  stopName?: string | null;
  /** The ETA's zone: the reader's display zone (default: the stop's). */
  etaTz?: string;
  zoneLabels?: boolean;
}): ReactNode {
  const t = tripStrip(estimate, stopTz, { zone: zoneLabels, stopName, etaTz });
  return (
    <section
      aria-label="Trip"
      className="absolute right-3.5 bottom-3.5 left-3.5 z-10 flex flex-wrap gap-x-[30px] gap-y-1 rounded-panel border border-line bg-raised px-4 py-2.5 shadow-pop"
    >
      <Cell label={t.target}>
        <b className="num text-[13.5px]">{t.left}</b>
      </Cell>
      <Cell label="Driving time">
        <b className="num text-[13.5px]">{t.driving}</b>
      </Cell>
      <Cell label="Rest required">
        <b className="text-[13.5px]">{t.rest}</b>
      </Cell>
      <Cell label={t.etaLabel} className="ml-auto text-right">
        {t.etaValue ? <b className={cx("num text-[13.5px]", TONE[t.tone])}>{t.etaValue}</b> : <b className={cx("text-[13.5px]", TONE[t.tone])}>{t.note}</b>}
        {t.etaValue && t.note ? <div className="text-secondary text-muted">{t.note}</div> : null}
      </Cell>
    </section>
  );
}
