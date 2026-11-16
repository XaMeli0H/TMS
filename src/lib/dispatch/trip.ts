// Display text for an estimate: the trip strip under the selected load, the
// buffer in the risk list and the progress bar. Times are shown in the stop's
// place zone; numbers come only from estimateStop().

import type { StopType } from "@/types/database";
import { formatDayTime, formatDuration } from "@/lib/format/datetime";
import { formatMiles } from "@/lib/format/distance";
import { isLatLng, straightLineDistance, type DistanceSource, type LatLng } from "./distance";
import type { StopEstimate } from "./eta";

export type TripTone = "ok" | "warn" | "bad" | "idle";

const DASH = "—";

/** 0 "None", 1 "One 10-hour break", n "n 10-hour breaks". */
export function restLabel(breaks: number): string {
  if (breaks === 0) return "None";
  if (breaks === 1) return "One 10-hour break";
  return `${breaks} 10-hour breaks`;
}

function riskTone(risk: StopEstimate["risk"]): TripTone {
  if (risk === "late") return "bad";
  if (risk === "at_risk") return "warn";
  if (risk === "on_time") return "ok";
  return "idle";
}

/** "ETA · appointment closes Sun 11/15 09:00" ("ETA", not "ETA est.": "est." reads as Eastern time, R-3). */
function closesLabel(windowEnd: string, late: boolean, tz: string, zone: boolean): string {
  return `ETA · appointment ${late ? "closed" : "closes"} ${formatDayTime(windowEnd, tz, undefined, { zone })}`;
}

/** "ETA Memphis, TN · appointment closes …" when the strip's miles are about another stop. */
function etaAt(label: string, stopName: string | null | undefined, other: boolean): string {
  return other && stopName ? label.replace(/^ETA/, `ETA ${stopName}`) : label;
}

/**
 * The trip strip of the selected load; `stopTz` is the current stop's place
 * zone (the appointment's close). `etaTz` (default `stopTz`): the zone of the
 * ETA's clock time, an event time — the reader's display zone on /live. `zone`: the load card's decision (cardShowsZones) — every day-time
 * carries its zone's name when the load's times span more than one zone.
 * `stopName`: the current stop ("Memphis, TN"). `target` labels the miles,
 * driving time and rest: "To Memphis, TN", or — for a truck already at the
 * current stop with stops ahead (estimate.next) — "To El Paso, TX (next
 * stop)" with the next leg's numbers, the ETA cell then naming the current
 * stop its risk is judged at. "Left" without a name.
 */
export function tripStrip(
  e: StopEstimate,
  stopTz: string,
  { zone = false, stopName = null, etaTz = stopTz }: { zone?: boolean; stopName?: string | null; etaTz?: string } = {},
): { target: string; left: string; driving: string; rest: string; etaLabel: string; etaValue: string | null; tone: TripTone; note: string | null } {
  const target = stopName ? `To ${stopName}` : "Left";
  const next = e.state === "estimated" || e.state === "arrived" ? e.next : undefined;
  const leg = next
    ? { target: `To ${next.place} (next stop)`, left: `${formatMiles(next.miles)} mi`, driving: formatDuration(next.drivingMin), rest: restLabel(next.breaks) }
    : null;
  switch (e.state) {
    case "estimated":
      return {
        target,
        left: `${formatMiles(e.milesLeft)} mi`,
        driving: formatDuration(e.drivingMin),
        rest: restLabel(e.breaks),
        ...leg,
        etaLabel: etaAt(closesLabel(e.windowEnd, e.risk === "late", stopTz, zone), stopName, leg !== null),
        etaValue: formatDayTime(e.eta, etaTz, undefined, { zone }),
        tone: riskTone(e.risk),
        note: e.clockKnown ? null : "Driver hours unknown, full clock assumed",
      };
    case "arrived":
      return { target, left: "0 mi", driving: DASH, rest: DASH, ...leg, etaLabel: "ETA", etaValue: null, tone: "ok", note: leg && stopName ? `At ${stopName}` : "At stop" };
    case "queued":
      return { target: "Left", left: DASH, driving: DASH, rest: DASH, etaLabel: "ETA", etaValue: null, tone: "idle", note: queuedText(e) };
    case "no_position":
    case "no_coordinates":
    case "stale_position":
      return {
        target,
        left: DASH,
        driving: DASH,
        rest: DASH,
        etaLabel: closesLabel(e.windowEnd, e.risk === "late", stopTz, zone),
        etaValue: null,
        tone: riskTone(e.risk),
        note:
          e.state === "no_position"
            ? "No truck position yet"
            : e.state === "stale_position"
              ? `Position is ${e.ageMin} min old`
              : "This stop has no coordinates, so there is no ETA.",
      };
  }
}

/**
 * The miles under a load's buffer in the loads grid and the risk list: "412
 * mi left" to the current stop ("412 mi to pickup" when it is a pickup, as the live list says), or "412 mi to next stop" for a truck already
 * at it with stops ahead (estimate.next); null without an estimate of miles.
 * `title` names the stop(s) the numbers are about.
 */
export function milesLine(e: StopEstimate, currentStop: string | null, stopType: StopType | null = null): { text: string; title: string | null } | null {
  const next = e.state === "estimated" || e.state === "arrived" ? e.next : undefined;
  if (next) {
    const mi = `${formatMiles(next.miles)} mi`;
    return { text: `${mi} to next stop`, title: `${currentStop ? `At ${currentStop}` : "At stop"} · next stop ${next.place}, ${mi}` };
  }
  if (e.state !== "estimated") return null;
  // To a pickup the live list's words, "412 mi to pickup" (QA ops: one phrase for one load); else "412 mi left".
  return { text: `${formatMiles(e.milesLeft)} mi ${stopType === "pickup" ? "to pickup" : "left"}`, title: currentStop ? `Next stop: ${currentStop}` : null };
}

/** "After 2611-00016": a load queued behind its truck's load (fix wave C-1). */
export function queuedText(e: { afterLoadNumber: string }): string {
  return `After ${e.afterLoadNumber}`;
}

/**
 * "+1h 05m" / "−0h 20m" toned by risk; "After 2611-00016" (muted) for a load
 * queued behind its truck's load; "No live data" without an estimate, or
 * "Late · no live data" once the window closed; "At stop". `uncertain` is true
 * when the buffer rests on an assumed (unknown) drive clock: a screen must
 * mark it, it cannot be dropped silently.
 */
export function bufferLabel(e: StopEstimate): { text: string; tone: TripTone; uncertain: boolean } {
  if (e.state === "estimated") return { text: formatDuration(e.bufferMin, { signed: true }), tone: riskTone(e.risk), uncertain: !e.clockKnown };
  if (e.state === "arrived") return { text: "At stop", tone: "ok", uncertain: false };
  if (e.state === "queued") return { text: queuedText(e), tone: "idle", uncertain: false };
  if (e.risk === "late") return { text: "Late · no live data", tone: "bad", uncertain: false };
  return { text: "No live data", tone: "idle", uncertain: false };
}

/**
 * Share of the trip done, 0..1, over the legs from the first stop to the last.
 * `currentIndex` is the current stop (first without `departed_at`); before the
 * first stop it is 0, past the last stop 1. Without `milesLeft` the truck is
 * placed at the stop it last departed. Any stop without coordinates → 0.
 */
export function tripProgress(
  stops: readonly (LatLng | null)[],
  currentIndex: number,
  milesLeft: number | null,
  distance: DistanceSource = straightLineDistance,
): number {
  if (!Number.isInteger(currentIndex) || stops.length < 2 || currentIndex <= 0) return 0;
  if (!stops.every((s): s is LatLng => s !== null && isLatLng(s))) return 0;
  if (currentIndex >= stops.length) return 1;

  const legs = stops.slice(1).map((s, k) => distance.miles(stops[k], s));
  if (!legs.every((l) => Number.isFinite(l) && l >= 0)) return 0;
  const total = legs.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;

  const before = legs.slice(0, currentIndex - 1).reduce((a, b) => a + b, 0); // at the stop just departed
  const atCurrent = before + legs[currentIndex - 1];
  const known = milesLeft !== null && Number.isFinite(milesLeft);
  const done = known ? Math.min(atCurrent, Math.max(before, atCurrent - milesLeft)) : before;
  return Math.min(1, Math.max(0, done / total));
}
