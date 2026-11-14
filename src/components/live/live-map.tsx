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
// changes. Any failure (no WebGL, a style or tile error, offline) falls back
// to the schematic, which draws the same markers.

import "maplibre-gl/dist/maplibre-gl.css";
import type { GeoJSONSource, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MapMarker, RouteLines } from "@/lib/dispatch/live-model";
import { MAP_STYLES, type MapTheme } from "@/lib/dispatch/map-style";
import { MapFallback } from "./map-fallback";
import { markerAttributes, markerClass } from "./marker";

type Lib = typeof import("maplibre-gl");
/** GeoJSON as MapLibre takes it (its own type, no extra package). */
type Geo = Exclude<Parameters<GeoJSONSource["setData"]>[0], string>;
type Reason = "offline" | "tiles" | "webgl";
type Props = { markers: MapMarker[]; route: RouteLines | null; layer: "loads" | "free"; selectedLoadId: string | null; hrefFor: Record<string, string> };

/** The worker bundle of maplibre-gl, emitted by the bundler as a static file. */
const WORKER_URL = new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;

/** The contiguous United States, before the first fit. */
const US_VIEW = { center: [-96, 38.5] as [number, number], zoom: 3.2 };
const SOURCES = ["route-travelled", "route-remaining", "route-destination"] as const;

const onlineEvents = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

function currentTheme(): MapTheme {
  const forced = document.documentElement.getAttribute("data-theme");
  if (forced === "dark" || forced === "light") return forced;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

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

export function LiveMap(p: Props): ReactNode {
  const router = useRouter();
  const container = useRef<HTMLDivElement>(null);
  const current = useRef<{ lib: Lib; map: MapLibreMap } | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLButtonElement; data: MapMarker }>());
  const fitted = useRef(false);
  const latest = useRef(p);
  const nav = useRef(router);
  const [failure, setFailure] = useState<"tiles" | "webgl" | null>(null);
  const online = useSyncExternalStore(
    onlineEvents,
    () => navigator.onLine,
    () => true,
  );
  const fallback: Reason | null = failure ?? (online ? null : "offline");
  const [ready, setReady] = useState(0);

  useEffect(() => {
    latest.current = p;
    nav.current = router;
  });

  /** Removes the map and its markers; safe to call twice. */
  const teardown = useRef(() => {
    for (const r of markers.current.values()) r.marker.remove();
    markers.current.clear();
    fitted.current = false;
    const c = current.current;
    current.current = null;
    c?.map.remove();
  });

  // Create the one map; offline there is none, and coming back online makes it again.
  useEffect(() => {
    const stop = teardown.current;
    if (!online) return;
    let cancelled = false;
    import("maplibre-gl")
      .then((lib) => {
        if (cancelled || !container.current) return;
        // MapLibre looks for its worker next to its own module, which a bundled
        // chunk is not; the bundler emits the worker file and gives its URL.
        lib.setWorkerUrl?.(WORKER_URL);
        let map: MapLibreMap;
        try {
          map = new lib.Map({ container: container.current, style: MAP_STYLES[currentTheme()], ...US_VIEW, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false });
        } catch {
          setFailure("webgl");
          return;
        }
        current.current = { lib, map };
        // The OpenFreeMap style carries the attribution (MAP_ATTRIBUTION); compact, away from the layer bar and the trip strip.
        map.addControl(new lib.AttributionControl({ compact: true }), "top-right");
        map.on("error", () => setFailure("tiles"));
        map.on("style.load", () => {
          addRouteLayers(map, latest.current.route);
          paintRoute(map);
        });
        setReady((n) => n + 1);
      })
      .catch(() => {
        if (!cancelled) setFailure("webgl");
      });
    return () => {
      cancelled = true;
      stop();
    };
  }, [online]);

  // A fallback replaces the map: remove the instance behind it.
  useEffect(() => {
    if (fallback) teardown.current();
  }, [fallback]);

  // Theme: the base style and our colours follow html[data-theme] and the system preference.
  useEffect(() => {
    let theme: MapTheme | null = null;
    const check = () => {
      const c = current.current;
      const t = currentTheme();
      if (theme === null) theme = t;
      if (!c || t === theme) return;
      theme = t;
      // A full swap fires style.load, which puts our layers back and repaints them.
      c.map.setStyle(MAP_STYLES[t], { diff: false });
    };
    check();
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    mq?.addEventListener("change", check);
    return () => {
      mo.disconnect();
      mq?.removeEventListener("change", check);
    };
  }, []);

  // Markers: created once per truck, moved and restyled in place.
  useEffect(() => {
    const c = current.current;
    if (!c || fallback) return;
    const shown = p.markers.filter((m) => m.layer === p.layer);
    const keep = new Set<string>();
    for (const m of shown) {
      keep.add(m.truckId);
      let rec = markers.current.get(m.truckId);
      if (!rec) {
        const el = document.createElement("button");
        el.type = "button";
        const marker = new c.lib.Marker({ element: el }).setLngLat([m.lng, m.lat]).addTo(c.map);
        const made = { marker, el, data: m };
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          const id = made.data.loadId;
          const href = id ? latest.current.hrefFor[id] : undefined;
          if (href) nav.current.push(href, { scroll: false });
        });
        markers.current.set(m.truckId, made);
        rec = made;
      } else {
        rec.marker.setLngLat([m.lng, m.lat]);
        rec.data = m;
      }
      const selected = m.loadId !== null && m.loadId === p.selectedLoadId;
      rec.el.removeAttribute("aria-disabled");
      for (const [k, v] of Object.entries(markerAttributes(m, selected))) rec.el.setAttribute(k, v);
      rec.el.className = markerClass(m, selected);
    }
    for (const [id, rec] of markers.current) {
      if (keep.has(id)) continue;
      rec.marker.remove();
      markers.current.delete(id);
    }
    // Fit to the trucks once; after that the view is the user's.
    if (!fitted.current && shown.length > 0) {
      fitted.current = true;
      if (shown.length === 1) c.map.jumpTo({ center: [shown[0].lng, shown[0].lat], zoom: 7 });
      else {
        const b = new c.lib.LngLatBounds();
        for (const m of shown) b.extend([m.lng, m.lat]);
        c.map.fitBounds(b, { padding: { top: 60, bottom: 110, left: 50, right: 50 }, maxZoom: 9, duration: 0 });
      }
    }
  }, [p.markers, p.layer, p.selectedLoadId, ready, fallback]);

  // The selected load's route: new data in the same sources.
  useEffect(() => {
    const c = current.current;
    if (c && !fallback) setRoute(c.map, p.route);
  }, [p.route, ready, fallback]);

  if (fallback) return <MapFallback {...p} reason={fallback} />;
  return <div ref={container} role="region" aria-label="Map" data-testid="live-map" className="h-full w-full" />;
}
