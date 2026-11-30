"use client";

// The live map on Apple Maps (MapKit JS), used when the server has Apple
// credentials (LiveMapSwitch). It draws what the MapLibre map draws, one to
// one: the markers of markersOn(markers, layer) with the same element, tones,
// labels, selection ring and click; the selected load's route (solid
// travelled part, dashed remaining part, the destination ring); one fit to
// the trucks, then the view is the user's; a chosen truck centred once; light
// or dark with the app theme. On the truck layers MapKit folds colliding
// truck markers into one cluster (clusteringIdentifier), drawn as our count
// badge (annotationForCluster); load markers and the chosen truck never fold
// (the MapLibre map does the same in screen space). Route colours are the theme tokens read at
// runtime. Apple's logo and legal link are MapKit's own and are never hidden.
// Zones are circles under the routes and markers with their names as labels
// (hidden while zoomed out), coloured by the theme's zone tokens.
// Any failure (script, token, authorization, init, timeout, a later MapKit
// error) calls onFail, and the switch draws the MapLibre map instead.
// With `mapTypeHref` it shows the "Map type" control (Map or Satellite, the
// latter as MapKit's hybrid type); a change only sets map.mapType, so the view
// is kept. Truck markers carry a solid token background, legible on imagery.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { markersOn, type LiveLayer, type MapMarker, type RouteLines } from "@/lib/dispatch/live-model";
import { zoneNorth, type MapZone } from "@/lib/zones/model";
import { LIVE_FOCUS_EVENT, type LiveFocusDetail } from "./events";
import { MAPKIT_TYPE, type MapType } from "./map-choice";
import { MapTypeToggle } from "./map-type-toggle";
import { clusterElement, isClusterable, isMarkerSelected, markerAttributes, markerClass, markerHref, markerText, SELECTED_Z } from "./marker";
import { currentTheme, onThemeChange, themeToken } from "./map-theme";
import { ZONE_FILL_OPACITY, ZONE_LABEL_MAX_SPAN_DEG, ZONE_LINE_WIDTH, ZONE_TOKEN, zoneLabelElement, zonesKey } from "./zones";
import { loadMapKit, onMapKitFailure, type MapKit, type MkAnnotation, type MkMap, type MkOverlay } from "./mapkit-loader";

type Props = {
  markers: MapMarker[];
  route: RouteLines | null;
  layer: LiveLayer;
  selectedLoadId: string | null;
  hrefFor: Record<string, string>;
  truckHrefFor?: Record<string, string>;
  selectedTruckId?: string | null;
  onFail: () => void;
  /** The map's type (`?map=`); standard by default. */
  mapType?: MapType;
  /** The links of the "Map type" control; without them it is not shown. */
  mapTypeHref?: Record<MapType, string>;
  /** Zones drawn as circles under the routes and markers, with their names when zoomed in. */
  zones?: MapZone[];
};

/** The contiguous United States before the first fit (the MapLibre map's centre -96, 38.5 at zoom 3.2). */
const US = { lat: 38.5, lng: -96, latSpan: 26, lngSpan: 62 };
/** The MapLibre map's fit: padding top, right, bottom, left; one truck at zoom 7, several no closer than zoom 9. */
const FIT_PADDING = [60, 50, 110, 50] as const;
const ONE_TRUCK_SPAN = { lat: 3, lng: 5 };
const MIN_SPAN = { lat: 0.8, lng: 1.2 };
/** The truck layers' markers that MapKit may fold into one cluster when they collide. */
const TRUCK_CLUSTER = "trucks";
/** A cluster's click: its members in view, inside the fit's padding. */
const CLUSTER_PADDING = [80, 60, 120, 60] as const;
const NO_ZONES: MapZone[] = [];
/** Unselected truck and cluster holders: the markers' smallest lift (marker.ts), above the zone labels (label holders have no z-index), below the map's controls. */
const TRUCK_Z = "1";

type Rec = { annotation: MkAnnotation; el: HTMLButtonElement; data: MapMarker; styled: string[] };
/** Zone circles and name labels on the map (a label's holder is the element MapKit positions). */
type ZoneItems = { overlays: MkOverlay[]; labels: { annotation: MkAnnotation; holder: HTMLElement }[] };

/** The annotation's element: MapKit places its bottom centre on the point; the inner element is moved down by half its height to centre it, as MapLibre does. */
function holder(child: HTMLElement): HTMLElement {
  const outer = document.createElement("div");
  child.classList.add("translate-y-1/2");
  outer.appendChild(child);
  return outer;
}

/** The destination: a dot on the land colour inside a faint ring, in the route colour (the MapLibre circle layers). */
function destinationElement(): HTMLElement {
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.setAttribute("data-testid", "route-destination");
  box.className = "pointer-events-none relative block size-[26px]";
  const ring = document.createElement("span");
  ring.className = "absolute inset-0 rounded-full border border-route/50";
  const dot = document.createElement("span");
  dot.className = "absolute top-1/2 left-1/2 size-[11px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-route bg-map-land";
  box.append(ring, dot);
  return box;
}

export function AppleMap(p: Props): ReactNode {
  const router = useRouter();
  const container = useRef<HTMLDivElement>(null);
  const current = useRef<{ mk: MapKit; map: MkMap } | null>(null);
  const recs = useRef(new Map<string, Rec>());
  const routeItems = useRef<{ overlays: MkOverlay[]; annotations: MkAnnotation[] }>({ overlays: [], annotations: [] });
  /** The zone circles and name labels on the map now. */
  const zoneItems = useRef<ZoneItems>({ overlays: [], labels: [] });
  /** Names show only while zoomed in; a map without a region (older MapKit) shows them. */
  const showZoneLabels = useRef(() => {
    const span = current.current?.map.region?.span?.latitudeDelta;
    const hide = typeof span === "number" && span > ZONE_LABEL_MAX_SPAN_DEG;
    for (const l of zoneItems.current.labels) l.holder.style.display = hide ? "none" : "";
  });
  /** The layer the view was last fitted to: fit once per layer, then the view is the user's (fix wave 1115, item 8). */
  const fitted = useRef<Props["layer"] | null>(null);
  const latest = useRef(p);
  const nav = useRef(router);
  const [ready, setReady] = useState(0);

  useEffect(() => {
    latest.current = p;
    nav.current = router;
  });

  // The one map for the component's lifetime.
  useEffect(() => {
    let cancelled = false;
    const fail = () => {
      if (!cancelled) latest.current.onFail();
    };
    const unsubscribe = onMapKitFailure(fail);
    loadMapKit()
      .then((mk) => {
        if (cancelled || !container.current) return;
        try {
          const map = new mk.Map(container.current, {
            colorScheme: currentTheme(),
            region: new mk.CoordinateRegion(new mk.Coordinate(US.lat, US.lng), new mk.CoordinateSpan(US.latSpan, US.lngSpan)),
            isRotationEnabled: false,
            showsMapTypeControl: false,
            mapType: MAPKIT_TYPE[latest.current.mapType ?? "standard"],
            showsPointsOfInterest: false,
            ...(mk.FeatureVisibility ? { showsCompass: mk.FeatureVisibility.Hidden } : {}),
          });
          current.current = { mk, map };
          map.addEventListener?.("region-change-end", showZoneLabels.current);
          // A cluster of trucks: our round badge with the count; a click shows its members.
          map.annotationForCluster = (cluster) => {
            const members = cluster.memberAnnotations ?? [];
            const el = clusterElement(members.length, () => {
              try {
                map.showItems(members, { animate: true, padding: new mk.Padding(...CLUSTER_PADDING) });
              } catch {
                // A zoom MapKit refuses leaves the view as it is.
              }
            });
            return new mk.Annotation(cluster.coordinate, () => {
              const h = holder(el);
              h.style.zIndex = TRUCK_Z;
              return h;
            }, { calloutEnabled: false, animates: false });
          };
          setReady((n) => n + 1);
        } catch {
          fail();
        }
      })
      .catch(fail);
    const records = recs.current;
    const onRegion = showZoneLabels.current;
    return () => {
      cancelled = true;
      unsubscribe();
      records.clear();
      const z = zoneItems.current;
      zoneItems.current = { overlays: [], labels: [] };
      try {
        current.current?.map.removeEventListener?.("region-change-end", onRegion);
        for (const o of z.overlays) current.current?.map.removeOverlay(o);
        for (const l of z.labels) current.current?.map.removeAnnotation(l.annotation);
      } catch {
        // The map is going away anyway.
      }
      routeItems.current = { overlays: [], annotations: [] };
      fitted.current = null;
      const c = current.current;
      current.current = null;
      try {
        c?.map.destroy();
      } catch {
        // The map's element is gone with the component anyway.
      }
    };
  }, []);

  // Markers: one annotation per truck, moved and restyled in place.
  useEffect(() => {
    const c = current.current;
    if (!c) return;
    const { mk, map } = c;
    const shown = markersOn(p.markers, p.layer);
    const keep = new Set<string>();
    for (const m of shown) {
      keep.add(m.truckId);
      const selected = isMarkerSelected(m, p.selectedLoadId, p.selectedTruckId);
      // Load markers and the chosen truck never fold into a cluster.
      const clusteringIdentifier = isClusterable(m, p.layer, selected) ? TRUCK_CLUSTER : null;
      let rec = recs.current.get(m.truckId);
      if (!rec) {
        const el = document.createElement("button");
        el.type = "button";
        const element = holder(el);
        const annotation = new mk.Annotation(new mk.Coordinate(m.lat, m.lng), () => element, { calloutEnabled: false, animates: false, displayPriority: 1000, clusteringIdentifier });
        const made: Rec = { annotation, el, data: m, styled: [] };
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          const href = markerHref(made.data, latest.current.hrefFor, latest.current.truckHrefFor);
          if (href) nav.current.push(href, { scroll: false });
        });
        map.addAnnotation(annotation);
        recs.current.set(m.truckId, made);
        rec = made;
      } else {
        rec.annotation.coordinate = new mk.Coordinate(m.lat, m.lng);
        rec.data = m;
        if ((rec.annotation.clusteringIdentifier ?? null) !== clusteringIdentifier) rec.annotation.clusteringIdentifier = clusteringIdentifier;
      }
      rec.el.textContent = markerText(m);
      rec.el.removeAttribute("aria-disabled");
      for (const [k, v] of Object.entries(markerAttributes(m, selected))) rec.el.setAttribute(k, v);
      rec.el.classList.remove(...rec.styled);
      rec.styled = markerClass(m, selected).split(" ").filter(Boolean);
      rec.el.classList.add(...rec.styled);
      // MapKit positions the holder, not the marker: the chosen one's holder is raised above the others.
      if (rec.el.parentElement) rec.el.parentElement.style.zIndex = selected ? SELECTED_Z : TRUCK_Z;
    }
    for (const [id, rec] of recs.current) {
      if (keep.has(id)) continue;
      map.removeAnnotation(rec.annotation);
      recs.current.delete(id);
    }
    // Fit to the layer's trucks once per layer (a layer change fits again, the
    // minute refresh never does); after that the view is the user's.
    if (fitted.current !== p.layer && shown.length > 0) {
      fitted.current = p.layer;
      const span = shown.length === 1 ? ONE_TRUCK_SPAN : MIN_SPAN;
      try {
        map.showItems(
          shown.map((m) => recs.current.get(m.truckId)!.annotation),
          { animate: false, padding: new mk.Padding(...FIT_PADDING), minimumSpan: new mk.CoordinateSpan(span.lat, span.lng) },
        );
      } catch {
        // A fit MapKit refuses leaves the starting view.
      }
    }
  }, [p.markers, p.layer, p.selectedLoadId, p.selectedTruckId, ready]);

  // A chosen truck: the map centres on it (once per choice; a refresh keeps the user's view).
  const centredOn = useRef<string | null>(null);
  useEffect(() => {
    const c = current.current;
    const id = p.selectedTruckId ?? null;
    if (!c || id === null) {
      if (id === null) centredOn.current = null;
      return;
    }
    if (centredOn.current === id) return;
    const m = p.markers.find((x) => x.truckId === id);
    if (!m) return;
    centredOn.current = id;
    c.map.setCenterAnimated(new c.mk.Coordinate(m.lat, m.lng), false);
  }, [p.selectedTruckId, p.markers, ready]);

  // A phone's list chose a load (LIVE_FOCUS_EVENT, live-sheet.tsx): the map centres on its truck, as the MapLibre map does.
  useEffect(() => {
    const onFocus = (e: Event) => {
      const c = current.current;
      const id = (e as CustomEvent<LiveFocusDetail>).detail?.loadId;
      const m = id ? latest.current.markers.find((x) => x.loadId === id) : undefined;
      if (!c || !m) return;
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      try {
        c.map.setCenterAnimated(new c.mk.Coordinate(m.lat, m.lng), !still);
      } catch {
        // A move MapKit refuses leaves the view as it is.
      }
    };
    window.addEventListener(LIVE_FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(LIVE_FOCUS_EVENT, onFocus);
  }, []);

  const [themeTick, setThemeTick] = useState(0);

  // Zones: circles and name labels under the route and markers; drawn again on new content or a new theme.
  // A MapKit refusal while drawing them (a call that throws) leaves no zones, one log line and the map
  // as it is: the trucks and routes stay, no onFail and no error for React.
  const zones = p.zones ?? NO_ZONES;
  const zoneSig = zonesKey(zones);
  useEffect(() => {
    const c = current.current;
    if (!c) return;
    const { mk, map } = c;
    for (const o of zoneItems.current.overlays) map.removeOverlay(o);
    for (const l of zoneItems.current.labels) map.removeAnnotation(l.annotation);
    zoneItems.current = { overlays: [], labels: [] };
    const added: ZoneItems = { overlays: [], labels: [] };
    try {
      const overlays: ZoneItems["overlays"] = [];
      const labels: ZoneItems["labels"] = [];
      for (const z of latest.current.zones ?? NO_ZONES) {
        const color = themeToken(ZONE_TOKEN[z.kind]);
        const style = new mk.Style({ ...(color ? { strokeColor: color, fillColor: color } : {}), strokeOpacity: 0.9, lineWidth: ZONE_LINE_WIDTH, fillOpacity: ZONE_FILL_OPACITY[z.kind] });
        overlays.push(new mk.CircleOverlay(new mk.Coordinate(z.lat, z.lng), z.radiusM, { style, enabled: false }));
        const north = zoneNorth(z);
        const el = document.createElement("div");
        el.className = "pointer-events-none";
        el.appendChild(zoneLabelElement(z));
        labels.push({ annotation: new mk.Annotation(new mk.Coordinate(north.lat, north.lng), () => el, { enabled: false, calloutEnabled: false, animates: false, displayPriority: 250 }), holder: el });
      }
      for (const o of overlays) {
        map.addOverlay(o);
        added.overlays.push(o);
      }
      for (const l of labels) {
        map.addAnnotation(l.annotation);
        added.labels.push(l);
      }
    } catch (e) {
      // No zones rather than some: whatever went on comes off again.
      try {
        for (const o of added.overlays) map.removeOverlay(o);
        for (const l of added.labels) map.removeAnnotation(l.annotation);
      } catch {
        // What MapKit will not take off stays; the trucks and routes are not touched.
      }
      console.error("[live] zones not drawn:", e instanceof Error ? e.message : String(e));
      return;
    }
    zoneItems.current = added;
    showZoneLabels.current();
  }, [zoneSig, ready, themeTick]);

  // The selected load's route, drawn again on a new route or theme (the colours are the theme's tokens).
  useEffect(() => {
    const c = current.current;
    if (!c) return;
    const { mk, map } = c;
    for (const o of routeItems.current.overlays) map.removeOverlay(o);
    for (const a of routeItems.current.annotations) map.removeAnnotation(a);
    routeItems.current = { overlays: [], annotations: [] };
    const r = p.route;
    if (!r) return;
    const color = themeToken("--route");
    const coords = (list: [number, number][]) => list.map(([lng, lat]) => new mk.Coordinate(lat, lng));
    const base = { ...(color ? { strokeColor: color } : {}), lineWidth: 2.5, lineCap: "round", lineJoin: "round" };
    const overlays: MkOverlay[] = [];
    const annotations: MkAnnotation[] = [];
    if (r.travelled.length > 1) overlays.push(new mk.PolylineOverlay(coords(r.travelled), { style: new mk.Style({ ...base, lineDash: [] }) }));
    // The mockup's dash "3 6" in pixels (MapKit counts in CSS pixels).
    if (r.remaining.length > 1) overlays.push(new mk.PolylineOverlay(coords(r.remaining), { style: new mk.Style({ ...base, lineDash: [3, 6] }) }));
    for (const o of overlays) map.addOverlay(o);
    if (r.destination) {
      const el = holder(destinationElement());
      const dest = new mk.Annotation(new mk.Coordinate(r.destination[1], r.destination[0]), () => el, { enabled: false, calloutEnabled: false, animates: false, displayPriority: 1000 });
      map.addAnnotation(dest);
      annotations.push(dest);
    }
    routeItems.current = { overlays, annotations };
  }, [p.route, zoneSig, ready, themeTick]);

  // Theme: MapKit's colour scheme and our route and zone colours follow html[data-theme] and the system preference.
  useEffect(() => {
    const check = () => {
      const c = current.current;
      if (!c) return;
      const t = currentTheme();
      if (c.map.colorScheme === t) return;
      c.map.colorScheme = t;
      setThemeTick((n) => n + 1);
    };
    check();
    return onThemeChange(check);
  }, [ready]);

  // Map type: only the type changes, never the camera.
  const mapType = p.mapType ?? "standard";
  useEffect(() => {
    const c = current.current;
    if (!c) return;
    const t = MAPKIT_TYPE[mapType];
    try {
      if (c.map.mapType !== t) c.map.mapType = t;
    } catch {
      // A type MapKit refuses leaves the map as it is.
    }
  }, [mapType, ready]);

  return (
    <>
      <div ref={container} role="region" aria-label="Map" data-testid="live-map" data-map="apple" data-map-type={mapType} className="h-full w-full" />
      {p.mapTypeHref ? <MapTypeToggle mapType={mapType} hrefFor={p.mapTypeHref} /> : null}
    </>
  );
}
