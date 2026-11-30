"use client";

// The live map (spec 5.1, 11): MapLibre on OpenFreeMap tiles. The only file
// that imports maplibre-gl (scanner: src/lib/qa/maplibre-scope.test.ts). The
// library is loaded in the browser only (dynamic import), so the server
// bundle and the first paint never carry it, and the list, the trip strip and
// the card work while it loads or when it cannot.
//
// One map instance for the component's lifetime, kept in a ref: props
// changes move markers and replace the route's data in place, so a refresh
// keeps the user's pan and zoom. Colours come from the theme tokens, read at
// runtime (getComputedStyle) and re-read with the base style when the theme
// changes. The schematic, which draws the same markers, replaces the map
// when WebGL fails (final for the page view), when the style, worker or
// first tiles fail before the first `load` (or a theme's new style fails
// before its `style.load`), after three errors within 30
// seconds later on (a single failed tile is ignored), or offline. Online
// again, or on the first refresh tick 5 minutes after a failure, the map is
// tried again; a failed retry falls back and restarts the wait.

import "maplibre-gl/dist/maplibre-gl.css";
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { markersOn, type LiveLayer, type MapMarker, type RouteLines } from "@/lib/dispatch/live-model";
import { clusterPoints, type ScreenPoint } from "@/lib/dispatch/cluster";
import { answerMissingImage, MAP_STYLES, type MapTheme } from "@/lib/dispatch/map-style";
import { LIVE_FOCUS_EVENT, LIVE_REFRESH_EVENT, type LiveFocusDetail } from "./events";
import { MapFallback } from "./map-fallback";
import { currentTheme, onThemeChange, themeToken } from "./map-theme";
import { compareZones, ZONE_KINDS, zoneNorth, zoneRing, type MapZone, type ZoneKind } from "@/lib/zones/model";
import { visibleLabelIds, ZONE_FILL_OPACITY, ZONE_LABEL_MIN_ZOOM, ZONE_LINE_WIDTH, ZONE_TOKEN, zoneLabelElement, zonesKey } from "./zones";
import { clusterElement, isClusterable, isMarkerSelected, markerAttributes, markerClass, markerHref, markerText } from "./marker";

type Lib = typeof import("maplibre-gl");
/** GeoJSON as MapLibre takes it (its own type, no extra package). */
type Geo = Exclude<Parameters<GeoJSONSource["setData"]>[0], string>;
type Reason = "offline" | "tiles" | "webgl";
type Failure = { reason: "tiles" | "webgl"; at: number };

/** After the first load, this many errors within BURST_MS make the map give up. */
const BURST_COUNT = 3;
const BURST_MS = 30_000;
/** A tiles failure is retried on the first refresh tick at least this long after it. */
const RETRY_MS = 5 * 60_000;
type Props = {
  markers: MapMarker[];
  route: RouteLines | null;
  layer: LiveLayer;
  selectedLoadId: string | null;
  hrefFor: Record<string, string>;
  /** The truck list's links (`?truck=`), keyed by truck id. */
  truckHrefFor?: Record<string, string>;
  /** The chosen truck (Free trucks or All trucks layer): marked, and the map is centred on it. */
  selectedTruckId?: string | null;
  /** Zones drawn as circles under the routes and markers, with their names from zoom 9. */
  zones?: MapZone[];
};

/** The worker bundle of maplibre-gl, emitted by the bundler as a static file. */
const WORKER_URL = new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;

/** The contiguous United States, before the first fit. */
const US_VIEW = { center: [-96, 38.5] as [number, number], zoom: 3.2 };
const SOURCES = ["route-travelled", "route-remaining", "route-destination"] as const;
/** Truck markers closer than this many pixels fold into a cluster (a unit-number pill is about 36 px wide). */
const CLUSTER_RADIUS_PX = 40;
/** From this zoom on nothing is clustered (trucks at one yard stay apart), and a cluster's click zooms no closer. */
const CLUSTER_MAX_ZOOM = 13;

const onlineEvents = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

const token = themeToken;

function line(coords: [number, number][]): Geo {
  return coords.length > 1 ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } : { type: "FeatureCollection", features: [] };
}

function routeData(route: RouteLines | null): Record<(typeof SOURCES)[number], Geo> {
  return {
    "route-travelled": line(route?.travelled ?? []),
    "route-remaining": line(route?.remaining ?? []),
    "route-destination": route?.destination ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: route.destination } } : { type: "FeatureCollection", features: [] },
  };
}

/** Our sources and layers on top of the base style (again after every setStyle). */
function addRouteLayers(map: MapLibreMap, route: RouteLines | null) {
  const data = routeData(route);
  for (const id of SOURCES) if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: data[id] });
  const round = { "line-cap": "round", "line-join": "round" } as const;
  if (!map.getLayer("route-travelled")) map.addLayer({ id: "route-travelled", type: "line", source: "route-travelled", layout: round, paint: { "line-width": 2.5 } });
  // The mockup's dash "3 6" in pixels; MapLibre counts dashes in line widths.
  if (!map.getLayer("route-remaining")) map.addLayer({ id: "route-remaining", type: "line", source: "route-remaining", layout: round, paint: { "line-width": 2.5, "line-dasharray": [1.2, 2.4] } });
  if (!map.getLayer("route-ring")) map.addLayer({ id: "route-ring", type: "circle", source: "route-destination", paint: { "circle-radius": 13, "circle-opacity": 0, "circle-stroke-width": 1, "circle-stroke-opacity": 0.5 } });
  if (!map.getLayer("route-destination")) map.addLayer({ id: "route-destination", type: "circle", source: "route-destination", paint: { "circle-radius": 4.5, "circle-stroke-width": 2 } });
}

/** Colours of our layers from the theme tokens (the base style brings its own). */
function paintRoute(map: MapLibreMap) {
  const route = token("--route");
  const land = token("--map-land");
  if (!route || !map.getLayer("route-travelled")) return;
  map.setPaintProperty("route-travelled", "line-color", route);
  map.setPaintProperty("route-remaining", "line-color", route);
  map.setPaintProperty("route-ring", "circle-stroke-color", route);
  map.setPaintProperty("route-destination", "circle-stroke-color", route);
  if (land) map.setPaintProperty("route-destination", "circle-color", land);
}

function setRoute(map: MapLibreMap, route: RouteLines | null) {
  const data = routeData(route);
  for (const id of SOURCES) map.getSource<GeoJSONSource>(id)?.setData(data[id]);
}

const NO_ZONES: MapZone[] = [];
const ZONE_KIND_LIST: ZoneKind[] = ZONE_KINDS.map((k) => k.value);

/** A match on the zone kind: one value per kind (the last kind is the fallback). */
function byKind<T extends string | number>(value: (k: ZoneKind) => T): ExpressionSpecification {
  const last = ZONE_KIND_LIST[ZONE_KIND_LIST.length - 1];
  return ["match", ["get", "kind"], ...ZONE_KIND_LIST.slice(0, -1).flatMap((k) => [k, value(k)]), value(last)] as unknown as ExpressionSpecification;
}

function zoneData(zones: MapZone[]): Geo {
  return {
    type: "FeatureCollection",
    features: zones.map((z) => ({ type: "Feature" as const, properties: { id: z.id, kind: z.kind }, geometry: { type: "Polygon" as const, coordinates: [zoneRing(z)] } })),
  };
}

/** Zone source and layers, below the route's (so routes and markers draw above them). */
function addZoneLayers(map: MapLibreMap, zones: MapZone[]) {
  if (!map.getSource("zones")) map.addSource("zones", { type: "geojson", data: zoneData(zones) });
  // Added before the route layers (on every style.load), so routes and markers draw above zones.
  const opacity = byKind((k) => ZONE_FILL_OPACITY[k]);
  if (!map.getLayer("zones-fill")) map.addLayer({ id: "zones-fill", type: "fill", source: "zones", paint: { "fill-opacity": opacity } });
  if (!map.getLayer("zones-line")) map.addLayer({ id: "zones-line", type: "line", source: "zones", paint: { "line-width": ZONE_LINE_WIDTH } });
}

/** Zone colours from the theme tokens; a missing token leaves the layer's default. */
function paintZones(map: MapLibreMap) {
  if (!map.getLayer("zones-fill")) return;
  const c = Object.fromEntries(ZONE_KIND_LIST.map((k) => [k, token(ZONE_TOKEN[k])])) as Record<ZoneKind, string>;
  if (ZONE_KIND_LIST.some((k) => !c[k])) return;
  const color = byKind((k) => c[k]);
  map.setPaintProperty("zones-fill", "fill-color", color);
  map.setPaintProperty("zones-line", "line-color", color);
}

function setZones(map: MapLibreMap, zones: MapZone[]) {
  map.getSource<GeoJSONSource>("zones")?.setData(zoneData(zones));
}

/** Below this width of the map the attribution starts collapsed (OPS-5). */
export const ATTRIBUTION_COLLAPSE_PX = 760;

/** Closes MapLibre's compact attribution of a map narrower than ATTRIBUTION_COLLAPSE_PX, as a drag of the map does. */
export function collapseAttribution(el: HTMLElement | null): void {
  if (!el || el.offsetWidth >= ATTRIBUTION_COLLAPSE_PX) return;
  const attrib = el.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show");
  if (!attrib) return;
  attrib.classList.remove("maplibregl-compact-show");
  attrib.setAttribute("open", "");
}

export function LiveMap(p: Props): ReactNode {
  const router = useRouter();
  const container = useRef<HTMLDivElement>(null);
  /**
   * The one map, its library and the base style theme it was given (minor 1: compared against this, not a closure).
   * `swapping`: a theme's style was asked for and its style.load has not come yet.
   */
  const current = useRef<{ lib: Lib; map: MapLibreMap; theme: MapTheme; swapping: boolean } | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLButtonElement; data: MapMarker; styled: string[] }>());
  /** The cluster badges on the map now; made again on every move and marker change. */
  const clusters = useRef<Marker[]>([]);
  /** The layer the view was last fitted to: fit once per layer, then the view is the user's (fix wave 1115, item 8). */
  const fitted = useRef<Props["layer"] | null>(null);
  /** The zone name labels on the map now, by zone id, with their zone. */
  const zoneLabels = useRef(new Map<string, { marker: Marker; zone: MapZone }>());
  /** The content signature of the zones now drawn, and the map it was drawn on (a new map or style starts again). */
  const zonesDrawn = useRef<{ key: string; map: MapLibreMap } | null>(null);
  const latest = useRef(p);
  const nav = useRef(router);
  const [failure, setFailure] = useState<Failure | null>(null);
  const failed = useRef<Failure | null>(null);
  const online = useSyncExternalStore(
    onlineEvents,
    () => navigator.onLine,
    () => true,
  );
  // Offline is said as such (it is what the user can act on), except after a WebGL failure, which is final.
  const fallback: Reason | null = failure?.reason === "webgl" ? "webgl" : !online ? "offline" : (failure?.reason ?? null);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    latest.current = p;
    nav.current = router;
    failed.current = failure;
  });

  /**
   * Truck markers on the truck layers that sit within CLUSTER_RADIUS_PX of
   * each other on screen are hidden behind one badge with their count; the
   * badge zooms to them. Load markers and the chosen truck are never folded.
   */
  const recluster = useRef(() => {
    for (const k of clusters.current) k.remove();
    clusters.current = [];
    const c = current.current;
    if (!c) return;
    const { layer, selectedLoadId, selectedTruckId } = latest.current;
    for (const rec of markers.current.values()) rec.el.style.display = "";
    // A map that cannot project (none yet in tests) or is zoomed in close draws every marker.
    if (typeof c.map.project !== "function" || typeof c.map.getZoom !== "function" || c.map.getZoom() >= CLUSTER_MAX_ZOOM) return;
    const points: ScreenPoint[] = [];
    for (const [id, rec] of markers.current) {
      if (!isClusterable(rec.data, layer, isMarkerSelected(rec.data, selectedLoadId, selectedTruckId))) continue;
      const q = c.map.project([rec.data.lng, rec.data.lat]);
      points.push({ id, x: q.x, y: q.y });
    }
    for (const g of clusterPoints(points, CLUSTER_RADIUS_PX).clusters) {
      const members = g.ids.flatMap((id) => markers.current.get(id) ?? []);
      for (const r of members) r.el.style.display = "none";
      const lng = members.reduce((sum, r) => sum + r.data.lng, 0) / members.length;
      const lat = members.reduce((sum, r) => sum + r.data.lat, 0) / members.length;
      const el = clusterElement(members.length, () => {
        const b = new c.lib.LngLatBounds();
        for (const r of members) b.extend([r.data.lng, r.data.lat]);
        c.map.fitBounds(b, { padding: 80, maxZoom: CLUSTER_MAX_ZOOM });
      });
      clusters.current.push(new c.lib.Marker({ element: el }).setLngLat([lng, lat]).addTo(c.map));
    }
  });

  /**
   * Names show from ZONE_LABEL_MIN_ZOOM on; of names that overlap on screen the first in the
   * compareZones order (zoneAt's) stays, the others are hidden (MapKit hides colliding labels itself).
   */
  const showZoneLabels = useRef(() => {
    const c = current.current;
    if (!c || typeof c.map.getZoom !== "function") return;
    const show = c.map.getZoom() >= ZONE_LABEL_MIN_ZOOM;
    const labels = [...zoneLabels.current.values()].sort((a, b) => compareZones(a.zone, b.zone)).map((l) => ({ id: l.zone.id, el: l.marker.getElement() }));
    for (const l of labels) l.el.style.display = show ? "" : "none";
    if (!show) return;
    const keep = visibleLabelIds(labels.map((l) => ({ id: l.id, rect: l.el.getBoundingClientRect() })));
    for (const l of labels) if (!keep.has(l.id)) l.el.style.display = "none";
  });

  /** Removes the map and its markers; safe to call twice. */
  const teardown = useRef(() => {
    for (const r of markers.current.values()) r.marker.remove();
    markers.current.clear();
    for (const k of clusters.current) k.remove();
    clusters.current = [];
    for (const l of zoneLabels.current.values()) l.marker.remove();
    zoneLabels.current.clear();
    fitted.current = null;
    const c = current.current;
    current.current = null;
    c?.map.remove();
  });

  // The one map: none offline or after a failure (the cleanup of the previous
  // run removed it first, so there are never two); made again when online
  // returns or the failure is cleared for a retry.
  useEffect(() => {
    const stop = teardown.current;
    if (!online || failure) return;
    let cancelled = false;
    const fail = (reason: Failure["reason"]) => {
      if (!cancelled) setFailure({ reason, at: Date.now() });
    };
    import("maplibre-gl")
      .then((lib) => {
        if (cancelled || !container.current) return;
        // MapLibre looks for its worker next to its own module, which a bundled
        // chunk is not; the bundler emits the worker file and gives its URL.
        lib.setWorkerUrl?.(WORKER_URL);
        const theme = currentTheme();
        let map: MapLibreMap;
        try {
          map = new lib.Map({ container: container.current, style: MAP_STYLES[theme], ...US_VIEW, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false });
        } catch {
          fail("webgl");
          return;
        }
        const entry = { lib, map, theme, swapping: false };
        current.current = entry;
        // The OpenFreeMap style carries the attribution (MAP_ATTRIBUTION); compact, away from the layer bar and the trip strip.
        map.addControl(new lib.AttributionControl({ compact: true }), "top-right");
        // MapLibre opens a compact attribution at first; on a narrow map (the card open) the open box
        // would reach under the layer bar, so it starts as its "i" button there (OPS-5). It opens on a
        // click, above the layer bar (globals.css).
        const collapseOnNarrow = () => collapseAttribution(container.current);
        map.once("load", collapseOnNarrow);
        map.once("idle", collapseOnNarrow);
        // Before the first load an error is the style, the worker or the first
        // tiles: fall back at once. After it, one failed tile or sprite is
        // noise; only a burst means the tile host is gone. An error while a
        // theme's style is being swapped in is the style failing: there is no
        // base map left to show, so it falls back at once like an early error.
        let loaded = false;
        let errors: number[] = [];
        map.on("load", () => {
          loaded = true;
        });
        // Clusters and zone names follow the zoom: worked out again once a move or zoom ends.
        map.on("moveend", () => {
          recluster.current();
          showZoneLabels.current();
        });
        map.on("zoomend", () => showZoneLabels.current());
        map.on("error", () => {
          if (!loaded || entry.swapping) return fail("tiles");
          const now = Date.now();
          errors = [...errors.filter((t) => now - t < BURST_MS), now];
          if (errors.length >= BURST_COUNT) fail("tiles");
        });
        // An image a base style asks for and its sprite lacks (circle-11 in the dark style): an empty
        // transparent one, so MapLibre does not warn. The resolver is the map's: each new style
        // (a theme swap) takes it over, so it is set once (R-6, fix round 2).
        map.setMissingStyleImageResolver((id) => answerMissingImage(map, id));
        map.on("style.load", () => {
          entry.swapping = false;
          addZoneLayers(map, latest.current.zones ?? NO_ZONES);
          paintZones(map);
          addRouteLayers(map, latest.current.route);
          paintRoute(map);
        });
        setReady((n) => n + 1);
      })
      .catch(() => {
        fail("webgl");
      });
    return () => {
      cancelled = true;
      stop();
    };
  }, [online, failure]);

  // Recovery of a tiles failure (a WebGL failure is final): at once when the
  // network returns, else on the first refresh tick RETRY_MS after it.
  useEffect(() => {
    const retry = (force: boolean) => {
      const f = failed.current;
      if (f?.reason === "tiles" && (force || Date.now() - f.at >= RETRY_MS)) setFailure(null);
    };
    const onOnline = () => retry(true);
    const onTick = () => retry(false);
    window.addEventListener("online", onOnline);
    window.addEventListener(LIVE_REFRESH_EVENT, onTick);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener(LIVE_REFRESH_EVENT, onTick);
    };
  }, []);

  // Theme: the base style and our colours follow html[data-theme] and the system preference.
  useEffect(() => {
    const check = () => {
      const c = current.current;
      if (!c) return; // a map made later starts with the theme of that moment
      const t = currentTheme();
      if (t === c.theme) return;
      c.theme = t;
      c.swapping = true;
      // A full swap fires style.load, which puts our layers back and repaints them.
      c.map.setStyle(MAP_STYLES[t], { diff: false });
    };
    check();
    return onThemeChange(check);
  }, []);

  // Markers: created once per truck, moved and restyled in place.
  useEffect(() => {
    const c = current.current;
    if (!c || fallback) return;
    const shown = markersOn(p.markers, p.layer);
    const keep = new Set<string>();
    for (const m of shown) {
      keep.add(m.truckId);
      let rec = markers.current.get(m.truckId);
      if (!rec) {
        const el = document.createElement("button");
        el.type = "button";
        const marker = new c.lib.Marker({ element: el }).setLngLat([m.lng, m.lat]).addTo(c.map);
        const made = { marker, el, data: m, styled: [] as string[] };
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          const href = markerHref(made.data, latest.current.hrefFor, latest.current.truckHrefFor);
          if (href) nav.current.push(href, { scroll: false });
        });
        markers.current.set(m.truckId, made);
        rec = made;
      } else {
        rec.marker.setLngLat([m.lng, m.lat]);
        rec.data = m;
      }
      const selected = isMarkerSelected(m, p.selectedLoadId, p.selectedTruckId);
      rec.el.textContent = markerText(m);
      rec.el.removeAttribute("aria-disabled");
      for (const [k, v] of Object.entries(markerAttributes(m, selected))) rec.el.setAttribute(k, v);
      // Only our own classes change: MapLibre's (maplibregl-marker …) position the element on the map.
      rec.el.classList.remove(...rec.styled);
      rec.styled = markerClass(m, selected).split(" ").filter(Boolean);
      rec.el.classList.add(...rec.styled);
    }
    for (const [id, rec] of markers.current) {
      if (keep.has(id)) continue;
      rec.marker.remove();
      markers.current.delete(id);
    }
    // Fit to the layer's trucks once per layer (a layer change fits again, the
    // minute refresh never does); after that the view is the user's.
    if (fitted.current !== p.layer && shown.length > 0) {
      fitted.current = p.layer;
      if (shown.length === 1) c.map.jumpTo({ center: [shown[0].lng, shown[0].lat], zoom: 7 });
      else {
        const b = new c.lib.LngLatBounds();
        for (const m of shown) b.extend([m.lng, m.lat]);
        c.map.fitBounds(b, { padding: { top: 60, bottom: 110, left: 50, right: 50 }, maxZoom: 9, duration: 0 });
      }
    }
    recluster.current();
  }, [p.markers, p.layer, p.selectedLoadId, p.selectedTruckId, ready, fallback]);

  // A chosen truck: the map centres on it (once per choice; a refresh keeps the user's view).
  const centredOn = useRef<string | null>(null);
  useEffect(() => {
    const c = current.current;
    const id = p.selectedTruckId ?? null;
    if (!c || fallback || id === null) {
      if (id === null) centredOn.current = null;
      return;
    }
    if (centredOn.current === id) return;
    const m = p.markers.find((x) => x.truckId === id);
    if (!m) return;
    centredOn.current = id;
    c.map.jumpTo({ center: [m.lng, m.lat] });
  }, [p.selectedTruckId, p.markers, ready, fallback]);

  // A phone's list chose a load (LIVE_FOCUS_EVENT, live-sheet.tsx): the map centres on its truck, zoom kept.
  useEffect(() => {
    const onFocus = (e: Event) => {
      const c = current.current;
      const id = (e as CustomEvent<LiveFocusDetail>).detail?.loadId;
      const m = id ? latest.current.markers.find((x) => x.loadId === id) : undefined;
      if (!c || !m || typeof c.map.easeTo !== "function") return;
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      c.map.easeTo({ center: [m.lng, m.lat], duration: still ? 0 : 300 });
    };
    window.addEventListener(LIVE_FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(LIVE_FOCUS_EVENT, onFocus);
  }, []);

  // The selected load's route: new data in the same sources.
  useEffect(() => {
    const c = current.current;
    if (c && !fallback) setRoute(c.map, p.route);
  }, [p.route, ready, fallback]);

  // Zones: new data in the same source; labels made again for the new set.
  useEffect(() => {
    const c = current.current;
    if (!c || fallback) return;
    const zones = p.zones ?? NO_ZONES;
    const key = zonesKey(zones);
    if (zonesDrawn.current?.key === key && zonesDrawn.current.map === c.map) return;
    zonesDrawn.current = { key, map: c.map };
    setZones(c.map, zones);
    for (const l of zoneLabels.current.values()) l.marker.remove();
    zoneLabels.current.clear();
    for (const z of zones) {
      const n = zoneNorth(z);
      zoneLabels.current.set(z.id, { marker: new c.lib.Marker({ element: zoneLabelElement(z), anchor: "bottom" }).setLngLat([n.lng, n.lat]).addTo(c.map), zone: z });
    }
    showZoneLabels.current();
  }, [p.zones, ready, fallback]);

  if (fallback) return <MapFallback {...p} reason={fallback} />;
  return <div ref={container} role="region" aria-label="Map" data-testid="live-map" className="h-full w-full" />;
}
