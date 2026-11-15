// The truck marker's look and name, shared by the map (DOM elements inside
// MapLibre markers) and the schematic fallback (React buttons). Token classes
// only: the colours follow the theme without any code.
import type { MapMarker } from "@/lib/dispatch/live-model";

const TONE = { ok: "bg-d-ok", warn: "bg-d-warn", bad: "bg-d-bad", idle: "bg-d-idle" } as const;

/** Visible name of a marker: "Truck 1041 · 64 mph · I-80 W", "…, free", "…, selected" is said by aria-pressed. */
export function markerName(m: MapMarker): string {
  return `Truck ${m.label}${m.layer === "free" ? " · free" : ""}`;
}

/** A truck not on a load (free, or any other truck on the All trucks layer): drawn as a truck marker, chosen by its truck. */
const isTruckMarker = (m: MapMarker) => m.layer !== "loads";

/**
 * A load's marker is a dot toned by risk. A free truck's marker (and any
 * other truck's on the All trucks layer) is a truck marker in the neutral
 * tone that carries its unit number (markerText), not a faint dot (fix wave C-4).
 */
export function markerClass(m: MapMarker, selected: boolean): string {
  const free = isTruckMarker(m);
  return [
    "block rounded-pill border-2 shadow-pop focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-selbar",
    free ? "border-text2 bg-raised px-1.5 py-px text-[11px] leading-[14px] font-semibold text-text whitespace-nowrap" : `border-map-land p-0 ${TONE[m.tone]}`,
    free ? (selected ? "ring-4 ring-route/30" : "") : selected ? "size-[15px] ring-4 ring-route/30" : "size-[13px]",
    m.stale ? "opacity-60" : "",
    m.loadId || free ? "cursor-pointer" : "cursor-default",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The text inside the marker: a truck marker's unit number; nothing on a load's dot. */
export function markerText(m: MapMarker): string {
  return isTruckMarker(m) ? m.unit : "";
}

/** Whether the marker is the chosen one: its load, or (a free truck) the truck itself. */
export function isMarkerSelected(m: MapMarker, selectedLoadId: string | null, selectedTruckId: string | null | undefined): boolean {
  if (m.loadId !== null) return m.loadId === selectedLoadId;
  return selectedTruckId != null && m.truckId === selectedTruckId;
}

/** Where choosing the marker leads: its load's link, or a free truck's own link. */
export function markerHref(m: MapMarker, hrefFor: Record<string, string>, truckHrefFor: Record<string, string> | undefined): string | undefined {
  return m.loadId ? hrefFor[m.loadId] : truckHrefFor?.[m.truckId];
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
  if (!m.loadId && !isTruckMarker(m)) a["aria-disabled"] = "true";
  return a;
}
