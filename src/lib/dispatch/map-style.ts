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

/**
 * Images some layers of the base styles ask for that the styles' sprites do
 * not have: MapLibre warns "Image "circle-11" could not be loaded" for each
 * (seen on /live in the dark theme, R-6). Nothing is drawn for them anyway.
 */
const MISSING_ICONS: readonly string[] = ["circle-11"];

const icon = (k: string) => k.startsWith("icon-");
const names = (v: unknown): boolean => (typeof v === "string" ? MISSING_ICONS.includes(v) : Array.isArray(v) ? v.some(names) : false);

/**
 * The base style without a request for a missing image (MapOptions and
 * setStyle `transformStyle`): a layer that also draws text loses its icon
 * properties, a layer that draws only the icon is dropped. No network: the
 * style is changed as it arrives, never fetched again.
 */
// Typed structurally: only live-map.tsx imports maplibre-gl (src/lib/qa/maplibre-scope.test.ts).
export function withoutMissingIcons<S extends { layers: readonly object[] }>(_previous: unknown, next: S): S {
  const layoutOf = (l: object): Record<string, unknown> | undefined => {
    const v = (l as { layout?: unknown }).layout;
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : undefined;
  };
  if (!next.layers.some((l) => names(layoutOf(l)?.["icon-image"]))) return next;
  const layers: object[] = [];
  for (const l of next.layers) {
    const layout = layoutOf(l);
    if (!layout || !names(layout["icon-image"])) {
      layers.push(l);
      continue;
    }
    if (layout["text-field"] === undefined) continue;
    layers.push({ ...l, layout: Object.fromEntries(Object.entries(layout).filter(([k]) => !icon(k))) });
  }
  return { ...next, layers };
}
