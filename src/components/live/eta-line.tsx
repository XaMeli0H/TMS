import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import type { StopEstimate } from "@/lib/dispatch/eta";
import { restLabel, tripStrip } from "@/lib/dispatch/trip";
import { formatDayTime, formatDuration } from "@/lib/format/datetime";
import { formatMiles } from "@/lib/format/distance";

const TONE = { ok: "text-ok", warn: "text-warn", bad: "text-bad", idle: "text-muted" } as const;

/**
 * The current stop's ETA in the card: "ETA Thu 19:26 (estimate)" in
 * `etaTz`, the reader's display zone (default: the stop's zone), toned by risk, "assumed hours" when the driver's clock is
 * unknown; without an estimate the plain reason ("No truck position yet").
 * Nothing once the truck has arrived (the stop shows its arrival). With
 * `zoneLabels` (the card shows more than one zone): "ETA Mon 11/16 18:26 PST".
 * A truck at this stop with stops ahead (estimate.next) also gets the next
 * leg: "Next stop El Paso, TX · 412 mi · 7h 30m driving".
 */
export function EtaLine({ estimate, stopTz, etaTz, zoneLabels = false }: { estimate: StopEstimate; stopTz: string; etaTz?: string; zoneLabels?: boolean }): ReactNode {
  const next = estimate.state === "estimated" || estimate.state === "arrived" ? estimate.next : undefined;
  const nextLine = next ? (
    <div className="num text-secondary text-muted">
      Next stop {next.place} · {formatMiles(next.miles)} mi · {formatDuration(next.drivingMin)} driving{next.breaks > 0 ? ` · ${restLabel(next.breaks).toLowerCase()}` : ""}
    </div>
  ) : null;
  if (estimate.state === "arrived") return nextLine;
  if (estimate.state !== "estimated") {
    return <div className="text-secondary text-muted">{tripStrip(estimate, stopTz).note}</div>;
  }
  const tone = estimate.risk === "late" ? "bad" : estimate.risk === "at_risk" ? "warn" : "ok";
  return (
    <>
      <div className="num text-secondary">
        <span className={cx("font-semibold", TONE[tone])}>ETA {formatDayTime(estimate.eta, etaTz ?? stopTz, undefined, { zone: zoneLabels })}</span>
        <span className="text-muted"> (estimate{estimate.clockKnown ? "" : ", assumed hours"})</span>
      </div>
      {nextLine}
    </>
  );
}
