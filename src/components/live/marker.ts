// The truck marker's look and name, shared by the map (DOM elements inside
// MapLibre markers) and the schematic fallback (React buttons). Token classes
// only: the colours follow the theme without any code.
import type { LiveLayer, MapMarker } from "@/lib/dispatch/live-model";
import { truckName } from "@/lib/dispatch/truck-label";

const TONE = { ok: "bg-d-ok", warn: "bg-d-warn", bad: "bg-d-bad", idle: "bg-d-idle" } as const;
/** A truck marker's border and text by state: moving in the on-time tone, stopped in the idle tone, offline muted (and dimmed). */
const STATE = { moving: "border-d-ok text-text", stopped: "border-d-idle text-text", offline: "border-line text-muted" } as const;

/** The chosen marker's look: a ring in the selection colour and a raised z-index (both renderers and the schematic map). */
export const SELECTED = "z-20 ring-4 ring-selbar";
/**
 * Every other marker and the cluster badges: the smallest lift, above the zone name labels (no
 * z-index) yet below MapLibre's control corners (z-index 2, the top-right one 20 in globals.css)
 * and the page's z-10 overlays.
 */
const LIFT = "z-[1]";
/** The z-index of the chosen marker's box where the renderer positions a wrapper around it (MapKit's annotation element). */
export const SELECTED_Z = "20";

/** Visible name of a marker: "Truck P1041TM · unit 1041 · 64 mph · I-80 W" ("Truck 1041 · …" without a plate), "… · free"; selected is said by aria-pressed. */
export function markerName(m: MapMarker): string {
  return `Truck ${m.label}${m.layer === "free" ? " · free" : ""}`;
}

/** A truck not on a load (free, or any other truck on the All trucks layer): drawn as a truck marker, chosen by its truck. */
const isTruckMarker = (m: MapMarker) => m.layer !== "loads";

/**
 * A load's marker is a dot toned by risk. A free truck's marker (and any
 * other truck's on the All trucks layer) is a compact pill that carries its
 * plate, or unit number without one (markerText), its border toned by the truck's state.
 */
export function markerClass(m: MapMarker, selected: boolean): string {
  const free = isTruckMarker(m);
  return [
    "block rounded-pill border-2 shadow-pop focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-selbar",
    free ? `bg-raised px-1 py-0 text-[10.5px] leading-[13px] font-semibold whitespace-nowrap ${STATE[m.state] ?? STATE.stopped}` : `border-map-land p-0 ${TONE[m.tone]}`,
    // The chosen marker (QA ops): a ring in the selection colour, above its neighbours, never dimmed. Every other marker gets LIFT, never both.
    free ? (selected ? SELECTED : LIFT) : selected ? `size-[15px] ${SELECTED}` : `size-[13px] ${LIFT}`,
    !selected && (m.stale || (free && m.state === "offline")) ? "opacity-60" : "",
    m.loadId || free ? "cursor-pointer" : "cursor-default",
  ]
    .filter(Boolean)
    .join(" ");
}

/** The text inside the marker: a truck marker's plate (its unit number without one); nothing on a load's dot. */
export function markerText(m: MapMarker): string {
  return isTruckMarker(m) ? truckName(m) : "";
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
    ...(isTruckMarker(m) && m.state ? { "data-state": m.state } : {}),
    title: isTruckMarker(m) && m.hover ? m.hover : m.label,
    "aria-label": markerName(m),
    "aria-pressed": selected ? "true" : "false",
  };
  if (!m.loadId && !isTruckMarker(m)) a["aria-disabled"] = "true";
  return a;
}

/**
 * Whether the marker may fold into a cluster: a truck marker (never a load's)
 * on the Free trucks or All trucks layer, and never the chosen one.
 */
export function isClusterable(m: MapMarker, layer: LiveLayer, selected: boolean): boolean {
  return layer !== "loads" && isTruckMarker(m) && !selected;
}

/** Nearby truck markers folded into one: a round badge with their count, lifted like the markers (z-[1]). */
export const CLUSTER_CLASS =
  "z-[1] grid size-[26px] cursor-pointer place-items-center rounded-full border-2 border-map-land bg-text2 text-[11px] leading-none font-semibold text-bg shadow-pop focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-selbar";

/** A cluster's name: "12 trucks: zoom in". */
export function clusterName(count: number): string {
  return `${count} trucks: zoom in`;
}

/** A cluster badge's element (a button); `onClick` zooms to its members. */
export function clusterElement(count: number, onClick: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = CLUSTER_CLASS;
  el.textContent = String(count);
  el.setAttribute("data-testid", "truck-cluster");
  el.setAttribute("aria-label", clusterName(count));
  el.title = `${count} trucks`;
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}
