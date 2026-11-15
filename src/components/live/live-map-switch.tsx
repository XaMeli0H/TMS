"use client";

// The live screen's map: Apple Maps when the server has Apple credentials and
// MapKit has not failed in this page view, else the MapLibre map with its own
// schematic fallback (chooseLiveMap). The area is never left empty: while
// MapKit loads it shows the map background, and any MapKit failure or the
// load timeout puts the MapLibre map in its place for the rest of the view.
import { useState, type ComponentProps, type ReactNode } from "react";
import { AppleMap } from "./apple-map";
import { LiveMap } from "./live-map";
import { chooseLiveMap } from "./map-choice";

export function LiveMapSwitch({ appleMaps, ...p }: ComponentProps<typeof LiveMap> & { appleMaps: boolean }): ReactNode {
  const [appleFailed, setAppleFailed] = useState(false);
  if (chooseLiveMap(appleMaps, appleFailed) === "apple") return <AppleMap {...p} onFail={() => setAppleFailed(true)} />;
  return <LiveMap {...p} />;
}
