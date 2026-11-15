// Which map the live screen draws: Apple Maps (MapKit JS) when the server has
// Apple credentials and MapKit has not failed in this page view; otherwise the
// MapLibre map (which has its own schematic fallback). A MapKit failure (the
// script, authorization, the token, init, or the load timeout) is final for
// the page view, so the two maps never flip back and forth.
export type LiveMapKind = "apple" | "maplibre";

export function chooseLiveMap(appleConfigured: boolean, appleFailed: boolean): LiveMapKind {
  return appleConfigured && !appleFailed ? "apple" : "maplibre";
}
