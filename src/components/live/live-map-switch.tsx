"use client";

// The live screen's map: Apple Maps when the server has Apple credentials and
// MapKit has not failed in this page view, else the MapLibre map with its own
// schematic fallback (chooseLiveMap). The area is never left empty: while
// MapKit loads it shows the map background, and any MapKit failure or the
// load timeout puts the MapLibre map in its place for the rest of the view.
import { useState, type ComponentProps, type ReactNode } from "react";
import { AppleMap } from "./apple-map";
import { LiveMap } from "./live-map";
import { chooseLiveMap, type MapType } from "./map-choice";

/** `mapType` and `mapTypeHref` reach the Apple map only: MapLibre and the schematic have no imagery, so no "Map type" control. */
export function LiveMapSwitch({
  appleMaps,
  mapType,
  mapTypeHref,
  ...p
}: ComponentProps<typeof LiveMap> & { appleMaps: boolean; mapType?: MapType; mapTypeHref?: Record<MapType, string> }): ReactNode {
  const [appleFailed, setAppleFailed] = useState(false);
  if (chooseLiveMap(appleMaps, appleFailed) === "apple") return <AppleMap {...p} mapType={mapType} mapTypeHref={mapTypeHref} onFail={() => setAppleFailed(true)} />;
  return <LiveMap {...p} />;
}
