import type { ReactNode } from "react";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { LiveModel, RouteLines } from "@/lib/dispatch/live-model";
import { FreeTruckList } from "./free-truck-list";
import { LayerToggle } from "./layer-toggle";
import { LiveMap } from "./live-map";
import { RiskList } from "./risk-list";
import { TripStrip } from "./trip-strip";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The live screen's body (the mockup's `.scr-live`): the risk list (300px;
 * the free trucks on the Free trucks layer),
 * the map with its layer bar and, for a selected active load, the trip strip;
 * the shared load card (320px) to the right when `?id=` is open.
 */
export function LiveScreen(p: {
  model: LiveModel;
  hrefFor: Record<string, string>;
  /** Free trucks' links (`?truck=`), keyed by truck id. */
  truckHrefFor: Record<string, string>;
  selectedId: string | null;
  /** The chosen free truck (`?truck=`), on the Free trucks layer. */
  selectedTruckId: string | null;
  layer: "loads" | "free";
  route: RouteLines | null;
  /** `zoneLabels`: the open card's zone decision (cardShowsZones), followed by the strip. */
  trip: { estimate: StopEstimate; stopTz: string; zoneLabels: boolean } | null;
  tz: string;
  searchParams: SearchParams;
  card: ReactNode;
}): ReactNode {
  return (
    <div className="flex min-h-0 flex-1">
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[300px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
        {p.layer === "free" ? (
          <FreeTruckList trucks={p.model.freeTrucks} hrefFor={p.truckHrefFor} selectedId={p.selectedTruckId} tz={p.tz} />
        ) : (
          <RiskList groups={p.model.groups} hrefFor={p.hrefFor} selectedId={p.selectedId} dataAt={p.model.dataAt} tz={p.tz} />
        )}
        <div className="relative min-h-0 overflow-hidden bg-map-bg">
          <div className="absolute inset-0">
            <LiveMap
              markers={p.model.markers}
              route={p.route}
              layer={p.layer}
              selectedLoadId={p.selectedId}
              hrefFor={p.hrefFor}
              truckHrefFor={p.truckHrefFor}
              selectedTruckId={p.selectedTruckId}
            />
          </div>
          <LayerToggle layer={p.layer} searchParams={p.searchParams} />
          {p.trip ? <TripStrip estimate={p.trip.estimate} stopTz={p.trip.stopTz} zoneLabels={p.trip.zoneLabels} /> : null}
        </div>
      </div>
      {p.card}
    </div>
  );
}
