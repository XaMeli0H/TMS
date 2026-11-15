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
 * The map's missing-image resolver (R-6, fix round 2), set once per map with
 * `map.setMissingStyleImageResolver((id) => answerMissingImage(map, id))`: a
 * layer of the base style asks for an image its sprite does not have
 * (circle-11 in the dark style). MapLibre awaits the resolver before it
 * treats the image as missing, so an image added here serves the request and
 * no "Image … could not be loaded" warning is printed (a `styleimagemissing`
 * listener comes too late for that). An empty 1×1 transparent image draws
 * nothing, as before. No request; the style and the images it has are left
 * as they are.
 */
export function answerMissingImage(map: ImageHost, id: string): void {
  if (typeof id !== "string" || id === "" || map.hasImage(id)) return;
  map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) });
}
