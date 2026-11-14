// The truck marker's look and name, shared by the map (DOM elements inside
// MapLibre markers) and the schematic fallback (React buttons). Token classes
// only: the colours follow the theme without any code.
import type { MapMarker } from "@/lib/dispatch/live-model";

const TONE = { ok: "bg-d-ok", warn: "bg-d-warn", bad: "bg-d-bad", idle: "bg-d-idle" } as const;

/** Visible name of a marker: "Truck 1041 · 64 mph · I-80 W", "…, free", "…, selected" is said by aria-pressed. */
export function markerName(m: MapMarker): string {
  return `Truck ${m.label}${m.layer === "free" ? " · free" : ""}`;
}

export function markerClass(m: MapMarker, selected: boolean): string {
  return [
    "block rounded-pill border-2 border-map-land p-0 shadow-pop focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-selbar",
    TONE[m.tone],
    selected ? "size-[15px] ring-4 ring-route/30" : "size-[13px]",
    m.stale ? "opacity-60" : "",
    m.loadId ? "cursor-pointer" : "cursor-default",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Attributes the tests and the e2e task read (data-testid, data-unit, data-tone, data-layer). */
export function markerAttributes(m: MapMarker, selected: boolean): Record<string, string> {
  const a: Record<string, string> = {
    "data-testid": "truck-marker",
    "data-unit": m.unit,
    "data-tone": m.tone,
    "data-layer": m.layer,
    title: m.label,
    "aria-label": markerName(m),
    "aria-pressed": selected ? "true" : "false",
  };
  if (!m.loadId) a["aria-disabled"] = "true";
  return a;
}
