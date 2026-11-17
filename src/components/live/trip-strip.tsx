import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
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
 * The strip's box over the map. On a phone it rides above the list sheet (--strip-b, live-sheet.tsx)
 * and gives way when the sheet is full.
 */
export const TRIP_STRIP_BOX =
  "absolute right-3.5 bottom-3.5 left-3.5 z-10 flex flex-wrap gap-x-[30px] gap-y-1 rounded-panel border border-line bg-raised px-4 py-2.5 shadow-pop max-md:right-2 max-md:bottom-[var(--strip-b,8px)] max-md:left-2 max-md:gap-x-5 max-md:px-3 max-md:motion-safe:transition-[bottom] max-md:motion-safe:duration-200 max-md:group-data-[dragging]/live:transition-none max-md:group-data-[snap=full]/live:hidden";

/** A phone's selected load on the map (`?view=map`): what the strip names and its two links. */
export interface MapFocus {
  loadNumber: string;
  lane: string;
  /** The load's card (the URL without `view`). */
  openHref: string;
  /** No load chosen (the URL without `id` and `view`). */
  closeHref: string;
}

/** The strip's first line on a phone: the load, Open load, and × to clear the choice. Phone only. */
export function MapFocusHead({ loadNumber, lane, openHref, closeHref }: MapFocus): ReactNode {
  return (
    <div data-map-focus="" className="flex basis-full items-center gap-2 border-b border-line pb-2 md:hidden">
      <div className="min-w-0 flex-1">
        <b className="num block">{loadNumber}</b>
        <span className="block truncate text-secondary text-text2" title={lane}>
          {lane}
        </span>
      </div>
      <Link href={openHref} scroll={false} className={buttonClass("secondary", "sm")}>
        Open load
      </Link>
      <Link href={closeHref} scroll={false} aria-label="Clear the selected load" className="-mr-2 inline-flex size-11 flex-none items-center justify-center rounded-small text-muted active:bg-hover">
        <Icon name="x" />
      </Link>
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
  head = null,
}: {
  estimate: StopEstimate;
  stopTz: string;
  stopName?: string | null;
  /** The ETA's zone: the reader's display zone (default: the stop's). */
  etaTz?: string;
  zoneLabels?: boolean;
  /** A phone's first line (MapFocusHead), or null. */
  head?: ReactNode;
}): ReactNode {
  const t = tripStrip(estimate, stopTz, { zone: zoneLabels, stopName, etaTz });
  return (
    <section aria-label="Trip" className={TRIP_STRIP_BOX}>
      {head}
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
