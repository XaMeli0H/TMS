// Base map of the live screen (spec 5.1, 11): OpenFreeMap's vector styles,
// open tiles that need no key and no account. Both styles answered 200 JSON
// on 2026-11-14. The style JSON carries its own colours; ours (markers, the
// route) come from the tokens in globals.css at runtime.

export const MAP_STYLES = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;

export type MapTheme = keyof typeof MAP_STYLES;

export const MAP_ATTRIBUTION = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";

/** What answerMissingImage needs of the map (typed structurally: only live-map.tsx imports maplibre-gl). */
export interface ImageHost {
  hasImage(id: string): boolean;
  addImage(id: string, image: { width: number; height: number; data: Uint8Array }): void;
}

/**
 * The map's "styleimagemissing" answer (R-6, fix round 1): a layer of the
 * base style asks for an image its sprite does not have (circle-11 in the
 * dark style), and MapLibre warns "Image … could not be loaded" unless the
 * image is added while the event is handled. An empty 1×1 transparent image
 * under that id draws nothing, as before, without the warning. No request;
 * the style and every image it has are left as they are.
 */
export function answerMissingImage(map: ImageHost, e: { id: string }): void {
  const id = e?.id;
  if (typeof id !== "string" || id === "" || map.hasImage(id)) return;
  map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
}
