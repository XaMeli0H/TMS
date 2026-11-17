"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LiveLayer, MapMarker, RouteLines } from "@/lib/dispatch/live-model";
import { markersOn, schematicLayout } from "@/lib/dispatch/live-model";
import { isMarkerSelected, markerAttributes, markerClass, markerHref, markerText } from "./marker";

const TEXT = {
  offline: "You are offline. Positions are drawn schematically.",
  tiles: "Map tiles are unavailable. Positions are drawn schematically.",
  webgl: "Map tiles are unavailable. Positions are drawn schematically.",
} as const;

/** What happens next: a WebGL failure is final for the page view. */
const RETRY = {
  offline: "The map will be retried when you are back online.",
  tiles: "The map will be retried in a few minutes.",
  webgl: null,
} as const;

const DEFAULT_BOX = { width: 800, height: 450 };
/** Margins of the drawing: the layer bar and the note above, the trip strip below. */
const TOP = 96;
const BOTTOM = 96;
const SIDE = 40;

/**
 * The map without tiles (no WebGL, a style or tile error, offline): an SVG
 * schematic on the map background with the same marker buttons, placed by an
 * equirectangular fit of every marker and route point, and the selected
 * load's route (travelled solid, remaining dashed, a ring on the destination).
 */
export function MapFallback(p: {
  markers: MapMarker[];
  route: RouteLines | null;
  layer: LiveLayer;
  selectedLoadId: string | null;
  hrefFor: Record<string, string>;
  /** The truck list's links (`?truck=`), keyed by truck id. */
  truckHrefFor?: Record<string, string>;
  selectedTruckId?: string | null;
  reason: "offline" | "tiles" | "webgl";
}): ReactNode {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(DEFAULT_BOX);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = markersOn(p.markers, p.layer);
  const route = p.route;
  const routePts = route ? [...route.travelled, ...route.remaining, ...(route.destination ? [route.destination] : [])] : [];
  const all = [...shown.map((m) => ({ lat: m.lat, lng: m.lng })), ...routePts.map(([lng, lat]) => ({ lat, lng }))];
  // Points stay clear of the layer bar and this note at the top and of the trip strip at the bottom.
  const inner = { width: Math.max(1, size.width - 2 * SIDE), height: Math.max(1, size.height - TOP - BOTTOM) };
  const xy = schematicLayout(all, inner, 0).map((q) => ({ x: q.x + SIDE, y: q.y + TOP }));
  const markerXy = xy.slice(0, shown.length);
  const routeXy = xy.slice(shown.length);
  const nT = route?.travelled.length ?? 0;
  const nR = route?.remaining.length ?? 0;
  const pts = (list: { x: number; y: number }[]) => list.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
  const travelled = routeXy.slice(0, nT);
  const remaining = routeXy.slice(nT, nT + nR);
  const dest = route?.destination ? routeXy[nT + nR] : null;

  return (
    <div ref={box} className="relative h-full w-full bg-map-bg" data-testid="map-fallback">
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${size.width} ${size.height}`}>
        <g className="fill-none stroke-map-grid" strokeWidth={1}>
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={`v${f}`} x1={size.width * f} x2={size.width * f} y1={0} y2={size.height} />
          ))}
          {[0.33, 0.66].map((f) => (
            <line key={`h${f}`} y1={size.height * f} y2={size.height * f} x1={0} x2={size.width} />
          ))}
        </g>
        {travelled.length > 1 ? (
          <polyline data-testid="route-travelled" points={pts(travelled)} className="fill-none stroke-route" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        ) : null}
        {remaining.length > 1 ? (
          <polyline data-testid="route-remaining" points={pts(remaining)} className="fill-none stroke-route" strokeWidth={2.5} strokeDasharray="3 6" strokeLinecap="round" strokeLinejoin="round" />
        ) : null}
        {dest ? (
          <g data-testid="route-destination">
            <circle cx={dest.x} cy={dest.y} r={13} className="fill-none stroke-route" strokeOpacity={0.5} strokeDasharray="2 3" />
            <circle cx={dest.x} cy={dest.y} r={4.5} className="fill-map-land stroke-route" strokeWidth={2} />
          </g>
        ) : null}
      </svg>
      {shown.map((m, i) => {
        const selected = isMarkerSelected(m, p.selectedLoadId, p.selectedTruckId);
        const href = markerHref(m, p.hrefFor, p.truckHrefFor);
        const attrs = markerAttributes(m, selected);
        return (
          <button
            key={m.truckId}
            type="button"
            {...attrs}
            className={`absolute -translate-x-1/2 -translate-y-1/2 ${markerClass(m, selected)}`}
            style={{ left: markerXy[i]?.x ?? 0, top: markerXy[i]?.y ?? 0 }}
            onClick={() => {
              if (href) router.push(href, { scroll: false });
            }}
          >
            {markerText(m) || null}
          </button>
        );
      })}
      <p className="absolute top-12 left-3.5 m-0 text-secondary text-muted max-md:top-[64px] max-md:right-3 max-md:left-3">
        <span>{TEXT[p.reason]}</span>
        {RETRY[p.reason] ? (
          <>
            {" "}
            <span>{RETRY[p.reason]}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}
