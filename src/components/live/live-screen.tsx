import type { ReactNode } from "react";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { LiveModel, RouteLines } from "@/lib/dispatch/live-model";
import { LayerToggle } from "./layer-toggle";
import { LiveMap } from "./live-map";
import { RiskList } from "./risk-list";
import { TripStrip } from "./trip-strip";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The live screen's body (the mockup's `.scr-live`): the risk list (300px),
 * the map with its layer bar and, for a selected active load, the trip strip;
 * the shared load card (320px) to the right when `?id=` is open.
 */
export function LiveScreen(p: {
  model: LiveModel;
  hrefFor: Record<string, string>;
  selectedId: string | null;
  layer: "loads" | "free";
  route: RouteLines | null;
  trip: { estimate: StopEstimate; stopTz: string } | null;
  tz: string;
  searchParams: SearchParams;
  card: ReactNode;
}): ReactNode {
  return (
    <div className="flex min-h-0 flex-1">
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[300px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
        <RiskList groups={p.model.groups} hrefFor={p.hrefFor} selectedId={p.selectedId} dataAt={p.model.dataAt} tz={p.tz} />
        <div className="relative min-h-0 overflow-hidden bg-map-bg">
          <div className="absolute inset-0">
            <LiveMap markers={p.model.markers} route={p.route} layer={p.layer} selectedLoadId={p.selectedId} hrefFor={p.hrefFor} />
          </div>
          <LayerToggle layer={p.layer} searchParams={p.searchParams} />
          {p.trip ? <TripStrip estimate={p.trip.estimate} stopTz={p.trip.stopTz} /> : null}
        </div>
      </div>
      {p.card}
    </div>
  );
}
