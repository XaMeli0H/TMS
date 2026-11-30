import type { ReactNode } from "react";
import type { StopEstimate } from "@/lib/dispatch/eta";
import type { LiveLayer, LiveModel, RouteLines } from "@/lib/dispatch/live-model";
import { TruckList } from "./free-truck-list";
import { LayerToggle } from "./layer-toggle";
import { LiveMapSwitch } from "./live-map-switch";
import { mapTypeOf } from "./map-choice";
import type { MapZone } from "@/lib/zones/model";
import { withParams } from "@/lib/shell/params";
import { RiskList } from "./risk-list";
import { MapFocusHead, TRIP_STRIP_BOX, TripStrip, type MapFocus } from "./trip-strip";
import { LiveSheetFrame } from "./live-sheet";
import { cx } from "@/components/ui/cx";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The live screen's body (the mockup's `.scr-live`): the risk list (300px;
 * the free trucks on the Free trucks layer, every truck on the All trucks layer),
 * the map with its layer bar and, for a selected active load, the trip strip;
 * the shared load card (320px) to the right when `?id=` is open.
 */
export function LiveScreen(p: {
  model: LiveModel;
  /** The room's zones, drawn on the map (only for members with Places view). */
  zones?: MapZone[];
  /** The zone each truck stands in, by truck id; named in the truck lists. */
  truckZones?: Record<string, MapZone>;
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
  /**
   * A phone's `?view=map` (live-sheet.tsx): the selected load shown on the map with its card closed;
   * its number and route, the link that opens the card and the one that clears the choice. Null otherwise.
   */
  mapFocus?: MapFocus | null;
  /** The server has Apple Maps credentials: the map is drawn with MapKit JS, MapLibre being the fallback. */
  appleMaps?: boolean;
}): ReactNode {
  // The Apple map's type lives in the URL (`?map=satellite`), like the layer.
  const mapTypeHref = { standard: withParams("/live", p.searchParams, { map: null }), satellite: withParams("/live", p.searchParams, { map: "satellite" }) };
  const list =
    p.layer === "free" ? (
      <TruckList key="trucks" trucks={p.model.freeTrucks} hrefFor={p.truckHrefFor} selectedId={p.selectedTruckId} zoneOf={p.truckZones} />
    ) : p.layer === "all" ? (
      <TruckList key="trucks" title="All trucks" empty="No trucks yet." trucks={p.model.allTrucks} hrefFor={p.truckHrefFor} selectedId={p.selectedTruckId} zoneOf={p.truckZones} />
    ) : (
      <RiskList key="risk" groups={p.model.groups} hrefFor={p.hrefFor} selectedId={p.selectedId} dataAt={p.model.dataAt} tz={p.tz} />
    );
  // A phone's view of a load on the map (`?view=map`, live-sheet.tsx): its number, Open load and Close over the trip strip.
  const focus = p.mapFocus ? <MapFocusHead {...p.mapFocus} /> : null;
  return (
    <div className="flex min-h-0 flex-1">
      <LiveSheetFrame
        initialSnap={p.mapFocus || p.selectedTruckId ? "peek" : "half"}
        list={list}
        map={
          <div key="map" className="@container relative min-h-0 overflow-hidden bg-map-bg max-md:absolute max-md:inset-x-0 max-md:top-0 max-md:bottom-[var(--peek)]">
            {/* Keys: these server-made siblings are rendered by a client component (LiveSheetFrame). */}
            <div key="map" className="absolute inset-0">
              <LiveMapSwitch
                appleMaps={p.appleMaps ?? false}
                markers={p.model.markers}
                zones={p.zones}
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
            <LayerToggle key="layers" layer={p.layer} searchParams={p.searchParams} defaultLayer={p.defaultLayer} />
            {p.trip ? (
              <TripStrip key="trip" estimate={p.trip.estimate} stopTz={p.trip.stopTz} stopName={p.trip.stopName} etaTz={p.trip.etaTz} zoneLabels={p.trip.zoneLabels} head={focus} />
            ) : focus ? (
              <section key="trip" aria-label="Selected load" className={cx(TRIP_STRIP_BOX, "md:hidden")}>
                {focus}
              </section>
            ) : null}
          </div>
        }
      />
      {p.card}
    </div>
  );
}
