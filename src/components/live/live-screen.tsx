import type { ReactNode } from "react";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { LiveLayer, LiveModel, RouteLines } from "@/lib/dispatch/live-model";
import { TruckList } from "./free-truck-list";
import { LayerToggle } from "./layer-toggle";
import { LiveMapSwitch } from "./live-map-switch";
import { mapTypeOf } from "./map-choice";
import { withParams } from "@/lib/shell/params";
import { RiskList } from "./risk-list";
import { TripStrip } from "./trip-strip";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The live screen's body (the mockup's `.scr-live`): the risk list (300px;
 * the free trucks on the Free trucks layer, every truck on the All trucks layer),
 * the map with its layer bar and, for a selected active load, the trip strip;
 * the shared load card (320px) to the right when `?id=` is open.
 */
export function LiveScreen(p: {
  model: LiveModel;
  hrefFor: Record<string, string>;
  /** The truck list's links (`?truck=`), keyed by truck id. */
  truckHrefFor: Record<string, string>;
  selectedId: string | null;
  /** The chosen truck (`?truck=`), on the Free trucks or All trucks layer. */
  selectedTruckId: string | null;
  layer: LiveLayer;
  /** The layer the page opens on without `?layer=` (defaultLiveLayer). */
  defaultLayer?: LiveLayer;
  route: RouteLines | null;
  /** `zoneLabels`: the open card's zone decision (cardShowsZones), followed by the strip. */
  trip: { estimate: StopEstimate; stopTz: string; stopName?: string | null; etaTz?: string; zoneLabels: boolean } | null;
  /** The reader's display zone: "Positions as of". */
  tz: string;
  searchParams: SearchParams;
  card: ReactNode;
  /** The server has Apple Maps credentials: the map is drawn with MapKit JS, MapLibre being the fallback. */
  appleMaps?: boolean;
}): ReactNode {
  // The Apple map's type lives in the URL (`?map=satellite`), like the layer.
  const mapTypeHref = { standard: withParams("/live", p.searchParams, { map: null }), satellite: withParams("/live", p.searchParams, { map: "satellite" }) };
  return (
    <div className="flex min-h-0 flex-1">
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[300px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]">
        {p.layer === "free" ? (
          <TruckList trucks={p.model.freeTrucks} hrefFor={p.truckHrefFor} selectedId={p.selectedTruckId} />
        ) : p.layer === "all" ? (
          <TruckList title="All trucks" empty="No trucks yet." trucks={p.model.allTrucks} hrefFor={p.truckHrefFor} selectedId={p.selectedTruckId} />
        ) : (
          <RiskList groups={p.model.groups} hrefFor={p.hrefFor} selectedId={p.selectedId} dataAt={p.model.dataAt} tz={p.tz} />
        )}
        <div className="@container relative min-h-0 overflow-hidden bg-map-bg">
          <div className="absolute inset-0">
            <LiveMapSwitch
              appleMaps={p.appleMaps ?? false}
              markers={p.model.markers}
              route={p.route}
              layer={p.layer}
              selectedLoadId={p.selectedId}
              hrefFor={p.hrefFor}
              truckHrefFor={p.truckHrefFor}
              selectedTruckId={p.selectedTruckId}
              mapType={mapTypeOf(p.searchParams.map)}
              mapTypeHref={mapTypeHref}
            />
          </div>
          <LayerToggle layer={p.layer} searchParams={p.searchParams} defaultLayer={p.defaultLayer} />
          {p.trip ? <TripStrip estimate={p.trip.estimate} stopTz={p.trip.stopTz} stopName={p.trip.stopName} etaTz={p.trip.etaTz} zoneLabels={p.trip.zoneLabels} /> : null}
        </div>
      </div>
      {p.card}
    </div>
  );
}
