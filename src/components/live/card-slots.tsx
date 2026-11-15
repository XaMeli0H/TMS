import type { LoadCardSlots } from "@/components/loads/load-card";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { DriverHos, LoadStopView, TruckPosition } from "@/types/database";
import { EtaLine } from "./eta-line";
import { HosTiles } from "./hos-tiles";
import { RiskPill } from "./risk-pill";

export type LoadLiveInfo = { estimate: StopEstimate | null; hos: DriverHos | null; position: TruckPosition | null; chained?: readonly string[] };

/**
 * What the live layer adds to the shared load card (on /live and /loads):
 * the risk pill in the header, the ETA line under the current stop (in that
 * stop's zone, `stopTz` when the stop row has none), the driver's hours under
 * the crew; the ETA and the clock carry their zone's name when the card says
 * so (`zoneLabels`, exploratory fix A2-3). Server-only use: `stopExtra` is a function and never reaches a
 * client component.
 */
export function liveCardSlots(info: LoadLiveInfo, stopTz: string, currentStopId: string | null, tz: string, now: Date = new Date()): LoadCardSlots {
  const { estimate } = info;
  return {
    headerExtra: estimate ? <RiskPill estimate={estimate} /> : undefined,
    stopExtra: (stop: LoadStopView, { zoneLabels }) =>
      estimate && stop.id === currentStopId ? <EtaLine estimate={estimate} stopTz={stop.place_timezone || stopTz} zoneLabels={zoneLabels} /> : null,
    crewExtra: ({ zoneLabels }) => <HosTiles hos={info.hos} tz={tz} now={now} zoneLabels={zoneLabels} />,
    // The ETA is printed in the stop's zone: the card counts it when it decides on zone names.
    zoneInstants: estimate?.state === "estimated" ? [{ iso: estimate.eta, tz: stopTz }] : [],
    // The loads queued with this one on its truck: planned in turn, not a conflict.
    chainedLoadIds: info.chained ?? [],
  };
}
