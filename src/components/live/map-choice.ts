// Which map the live screen draws: Apple Maps (MapKit JS) when the server has
// Apple credentials and MapKit has not failed in this page view; otherwise the
// MapLibre map (which has its own schematic fallback). A MapKit failure (the
// script, authorization, the token, init, or the load timeout) is final for
// the page view, so the two maps never flip back and forth.
export type LiveMapKind = "apple" | "maplibre";

/**
 * The Apple map's type (`?map=satellite`; the live screen keeps its view in
 * the URL): "standard" (the default look) or "satellite", drawn as MapKit's
 * hybrid type so roads and labels stay readable over the imagery. MapLibre and
 * the schematic have no imagery, so they never offer it.
 */
export type MapType = "standard" | "satellite";

export function mapTypeOf(v: string | string[] | undefined): MapType {
  return (Array.isArray(v) ? v[0] : v) === "satellite" ? "satellite" : "standard";
}

/** MapKit JS's mapType value for each choice. */
export const MAPKIT_TYPE: Record<MapType, string> = { standard: "standard", satellite: "hybrid" };

export function chooseLiveMap(appleConfigured: boolean, appleFailed: boolean): LiveMapKind {
  return appleConfigured && !appleFailed ? "apple" : "maplibre";
}
