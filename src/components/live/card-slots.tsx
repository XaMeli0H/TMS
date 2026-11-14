import type { LoadCardSlots } from "@/components/loads/load-card";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { DriverHos, LoadStopView, TruckPosition } from "@/types/database";
import { EtaLine } from "./eta-line";
import { HosTiles } from "./hos-tiles";
import { RiskPill } from "./risk-pill";

export type LoadLiveInfo = { estimate: StopEstimate | null; hos: DriverHos | null; position: TruckPosition | null };

/**
 * What the live layer adds to the shared load card (on /live and /loads):
 * the risk pill in the header, the ETA line under the current stop (in that
 * stop's zone, `stopTz` when the stop row has none), the driver's hours under
 * the crew. Server-only use: `stopExtra` is a function and never reaches a
 * client component.
 */
export function liveCardSlots(info: LoadLiveInfo, stopTz: string, currentStopId: string | null, tz: string, now: Date = new Date()): LoadCardSlots {
  const { estimate } = info;
  return {
    headerExtra: estimate ? <RiskPill estimate={estimate} /> : undefined,
    stopExtra: (stop: LoadStopView) => (estimate && stop.id === currentStopId ? <EtaLine estimate={estimate} stopTz={stop.place_timezone || stopTz} /> : null),
    crewExtra: <HosTiles hos={info.hos} tz={tz} now={now} />,
  };
}
