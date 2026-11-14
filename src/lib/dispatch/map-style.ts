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
