import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { DetailSection } from "@/components/masterdata/detail-blocks";
import { cx } from "@/components/ui/cx";
import { formatDayTime, formatTime, formatWindow, todayIn, zoneName, type ZoneOption } from "@/lib/format/datetime";
import { formatStopWindow } from "@/lib/loads/fcfs";
import type { CardOffers } from "@/lib/loads/card";
import type { CardZoneContext } from "./load-card";
import { currentStopIndex } from "@/lib/loads/status-machine";
import type { LoadDetail } from "@/lib/loads/types";
import type { LoadStopView } from "@/types/database";
import { crewBlockedId } from "./load-crew";
import { NextStepButton, NextStepMessage, NextStepState } from "./next-step-button";

/**
 * "Arrived Wed 11/11 13:42 · departed 15:10" (the day again when it departed another day), or "Appointment Mon 11/16 07:00–14:00", in the place's zone.
 * With `{ zone: true }` each day-time carries the zone's short name ("Arrived Wed 11/11 13:42 EST · departed 15:10"); a same-day departure
 * repeats it only when the name changed in between (a daylight-saving night).
 */
export function stopTimes(s: LoadStopView, opts: ZoneOption = {}): string {
  const tz = s.place_timezone;
  if (s.arrived_at === null) return s.fcfs ? formatStopWindow(s.appointment_start, s.appointment_end, tz, true, undefined, opts) : `Appointment ${formatWindow(s.appointment_start, s.appointment_end, tz, undefined, opts)}`;
  const arrived = `Arrived ${formatDayTime(s.arrived_at, tz, undefined, opts)}`;
  if (s.departed_at === null) return arrived;
  const sameDay = todayIn(tz, new Date(s.arrived_at)) === todayIn(tz, new Date(s.departed_at));
  if (!sameDay) return `${arrived} · departed ${formatDayTime(s.departed_at, tz, undefined, opts)}`;
  const nameChanged = !!opts.zone && zoneName(s.arrived_at, tz) !== zoneName(s.departed_at, tz);
  return `${arrived} · departed ${formatTime(s.departed_at, tz, { zone: nameChanged })}`;
}

const place = (s: LoadStopView) => `${s.place_name}, ${s.place_city}, ${s.place_state}`;

/**
 * The "Stops" section (the mockup's `.stop` rows): a marker per stop (done:
 * departed; current: the first not departed, ringed; later: idle), the
 * place, its times, then `stopExtra` (Phase 3). With a next step the current
 * stop carries its button — the first stop for "Mark assigned" and "Start
 * trip". A route the load cannot travel gets one plain line.
 */
export function LoadStops({
  detail,
  offers,
  canEdit,
  returnTo,
  assignHref,
  stopExtra,
  zoneLabels = false,
}: {
  detail: LoadDetail;
  offers: CardOffers;
  canEdit: boolean;
  returnTo: string;
  /** Where "Assign crew" leads (`assign=1`), for a booked load without its crew. */
  assignHref: string;
  stopExtra?: (stop: LoadStopView, ctx: CardZoneContext) => ReactNode;
  /** The card shows more than one zone: every time carries its zone's short name (cardShowsZones). */
  zoneLabels?: boolean;
}) {
  const { load, stops } = detail;
  const closed = load.status === "cancelled" || load.status === "delivered";
  const current = closed ? null : currentStopIndex(stops);
  const step = offers.next;
  const stepAt = step === null ? null : step.stopId === null ? 0 : stops.findIndex((s) => s.id === step.stopId);
  // A booked load without its driver or truck leads with "Assign crew" where "Mark assigned" would be (fix round 1, ruling 1).
  const assignAt = offers.assignCrew ? 0 : null;

  const rows = (
    <ol className="m-0 list-none p-0">
      {stops.map((s, i) => {
        const done = s.departed_at !== null;
        const isCurrent = i === current;
        return (
          <li key={s.id} data-stop={s.id} className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-2 pb-2.5 before:absolute before:bottom-0 before:left-[5px] before:top-[14px] before:w-px before:bg-line last:before:hidden">
            <i
              aria-hidden="true"
              className={cx("mt-[3px] block size-[11px] rounded-pill", isCurrent ? "border-2 border-d-bad bg-bg" : done ? "bg-d-ok" : "bg-d-idle")}
            />
            <div className="min-w-0">
              <div className="[overflow-wrap:anywhere]">
                {s.stop_type === "pickup" ? "Pickup" : "Delivery"} · {place(s)}
                {isCurrent ? <span className="sr-only"> (current stop)</span> : null}
              </div>
              <div className="num text-secondary text-muted">{stopTimes(s, { zone: zoneLabels })}</div>
              {detail.trip?.stopIndex[s.id] ? <div className="num text-secondary text-muted">{`Trip stop ${detail.trip.stopIndex[s.id]} of ${detail.trip.stopCount}`}</div> : null}
              {stopExtra ? stopExtra(s, { zoneLabels }) : null}
              {step !== null && i === stepAt ? (
                <NextStepButton
                  loadId={load.id}
                  updatedAt={load.updated_at}
                  label={step.label}
                  returnTo={returnTo}
                  disabled={offers.nextBlocked !== null}
                  describedBy={offers.nextBlocked !== null ? crewBlockedId(load.id) : undefined}
                />
              ) : null}
              {i === assignAt ? (
                <Link href={assignHref} scroll={false} className={buttonClass("secondary", "sm", "mt-1.5")}>
                  Assign crew
                </Link>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );

  return (
    <DetailSection title="Stops">
      {stops.length === 0 ? <p className="m-0 text-muted">No stops.</p> : null}
      {/* With the edit right the quick button's answer lives here, at a fixed place, for the whole list. */}
      {canEdit ? (
        <NextStepState key={load.id} updatedAt={load.updated_at}>
          {rows}
          {step === null ? <NextStepMessage /> : null}
        </NextStepState>
      ) : (
        rows
      )}
      {offers.routeBroken ? <p className="m-0 text-secondary text-bad">The stops need fixing before this load can move: a pickup first, a delivery last.</p> : null}
    </DetailSection>
  );
}
