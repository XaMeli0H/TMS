"use client";

// A load's planned route (spec 2026-12-01, addresses and route miles): the
// stops numbered with P or D, road legs as solid lines in the route colour,
// straight estimates dashed, the empty leg dashed and lighter, fitted to all
// points. Apple Maps (MapKit JS) when the server has Apple credentials and
// MapKit has not failed in this page view (chooseLiveMap, as on /live);
// otherwise an SVG schematic on the map background. MapLibre stays on /live
// alone (scanner src/lib/qa/maplibre-scope.test.ts).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { chooseLiveMap } from "@/components/live/map-choice";
import { currentTheme, onThemeChange, themeToken } from "@/components/live/map-theme";
import { loadMapKit, onMapKitFailure, type MkMap } from "@/components/live/mapkit-loader";
import type { PlannedLeg, RouteStop } from "@/lib/loads/route";

export interface RouteMarker {
  lat: number;
  lng: number;
  /** "1 P", "2 D". */
  label: string;
  name: string;
}
export interface RouteLine {
  /** [lat, lng] points. */
  points: [number, number][];
  dashed: boolean;
  /** The empty leg: drawn lighter. */
  light: boolean;
}

export const NOT_ENOUGH = "Not enough stops with coordinates to draw a route";

/** The markers (stops with coordinates, by sequence) and lines (each leg) to draw; `enough` is two points or more. Pure. */
export function routeFeatures(stops: readonly RouteStop[], legs: readonly PlannedLeg[]): { markers: RouteMarker[]; lines: RouteLine[]; enough: boolean } {
  const markers = [...stops]
    .sort((a, b) => a.sequence - b.sequence)
    .filter((s) => s.lat !== null && s.lng !== null && Number.isFinite(s.lat) && Number.isFinite(s.lng))
    .map((s) => ({ lat: s.lat as number, lng: s.lng as number, label: `${s.sequence} ${s.stop_type === "pickup" ? "P" : "D"}`, name: s.name }));
  const lines = legs.map((l) => ({
    points: l.line && l.line.length >= 2 ? l.line : ([[l.from.lat, l.from.lng], [l.to.lat, l.to.lng]] as [number, number][]),
    dashed: !l.road || l.empty,
    light: l.empty,
  }));
  return { markers, lines, enough: markers.length >= 2 };
}

const MARKER = "block rounded-pill border-2 border-map-land bg-route px-1.5 text-[10.5px] leading-[15px] font-semibold whitespace-nowrap text-bg shadow-pop focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-selbar";
const DASH = [3, 6];

/** The route map, or the empty-state line when fewer than two stops have coordinates. `appleMaps`: the server has Apple credentials. */
export function RouteMap(p: { stops: RouteStop[]; legs: PlannedLeg[]; appleMaps: boolean }): ReactNode {
  const [appleFailed, setAppleFailed] = useState(false);
  // One set of features per stops and legs: the Apple map is drawn again only when they change.
  const f = useMemo(() => routeFeatures(p.stops, p.legs), [p.stops, p.legs]);
  if (!f.enough) return <p className="m-0 text-secondary text-muted">{NOT_ENOUGH}</p>;
  return (
    <div className="relative h-64 w-full overflow-hidden rounded-panel border border-line bg-map-bg" data-testid="route-map">
      {chooseLiveMap(p.appleMaps, appleFailed) === "apple" ? <AppleRoute markers={f.markers} lines={f.lines} onFail={() => setAppleFailed(true)} /> : <SchematicRoute markers={f.markers} lines={f.lines} />}
    </div>
  );
}

/** The marker's caption: its label, and the stop's name once clicked. */
function MarkerButton({ m, open, onClick }: { m: RouteMarker; open: boolean; onClick: () => void }): ReactNode {
  return (
    <button type="button" className={MARKER} aria-label={`${m.label}: ${m.name}`} aria-expanded={open} onClick={onClick}>
      {open ? `${m.label} · ${m.name}` : m.label}
    </button>
  );
}

function AppleRoute({ markers, lines, onFail }: { markers: RouteMarker[]; lines: RouteLine[]; onFail: () => void }): ReactNode {
  const container = useRef<HTMLDivElement>(null);
  const fail = useRef(onFail);
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    fail.current = onFail;
  });
  useEffect(() => onThemeChange(() => setTheme((n) => n + 1)), []);

  useEffect(() => {
    let cancelled = false;
    let map: MkMap | null = null;
    const unsubscribe = onMapKitFailure(() => {
      if (!cancelled) fail.current();
    });
    loadMapKit()
      .then((mk) => {
        if (cancelled || !container.current) return;
        try {
          map = new mk.Map(container.current, { colorScheme: currentTheme(), isRotationEnabled: false, showsMapTypeControl: false, showsPointsOfInterest: false });
          const color = themeToken("--route");
          const overlays = lines.map(
            (l) =>
              new mk.PolylineOverlay(
                l.points.map(([lat, lng]) => new mk.Coordinate(lat, lng)),
                { style: new mk.Style({ ...(color ? { strokeColor: color } : {}), strokeOpacity: l.light ? 0.5 : 1, lineWidth: 3, lineCap: "round", lineJoin: "round", lineDash: l.dashed ? DASH : [] }) },
              ),
          );
          const annotations = markers.map((m) => {
            const el = document.createElement("button");
            el.type = "button";
            el.className = MARKER;
            el.setAttribute("aria-label", `${m.label}: ${m.name}`);
            el.textContent = m.label;
            el.addEventListener("click", () => {
              const open = el.textContent === m.label;
              el.textContent = open ? `${m.label} · ${m.name}` : m.label;
              el.setAttribute("aria-expanded", String(open));
            });
            return new mk.Annotation(new mk.Coordinate(m.lat, m.lng), () => el, { calloutEnabled: false, animates: false });
          });
          for (const o of overlays) map.addOverlay(o);
          for (const a of annotations) map.addAnnotation(a);
          map.showItems([...annotations, ...overlays], { animate: false, padding: new mk.Padding(40, 40, 40, 40) });
        } catch {
          fail.current();
        }
      })
      .catch(() => {
        if (!cancelled) fail.current();
      });
    return () => {
      cancelled = true;
      unsubscribe();
      map?.destroy();
    };
  }, [markers, lines, theme]);

  return <div ref={container} role="region" aria-label="Route map" data-map="apple" className="h-full w-full" />;
}

const BOX = { width: 600, height: 256, pad: 32 };

/** Equirectangular fit of every point into the box (longitudes scaled by the middle latitude). Pure. */
export function fitPoints(points: readonly [number, number][]): (p: [number, number]) => [number, number] {
  const lats = points.map((p) => p[0]);
  const lngs = points.map((p) => p[1]);
  const k = Math.cos((((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI) / 180);
  const minX = Math.min(...lngs) * k;
  const maxX = Math.max(...lngs) * k;
  const minY = Math.min(...lats);
  const maxY = Math.max(...lats);
  const scale = Math.min((BOX.width - 2 * BOX.pad) / (maxX - minX || 1), (BOX.height - 2 * BOX.pad) / (maxY - minY || 1));
  const ox = (BOX.width - (maxX - minX) * scale) / 2;
  const oy = (BOX.height - (maxY - minY) * scale) / 2;
  return ([lat, lng]) => [ox + (lng * k - minX) * scale, oy + (maxY - lat) * scale];
}

function SchematicRoute({ markers, lines }: { markers: RouteMarker[]; lines: RouteLine[] }): ReactNode {
  const [open, setOpen] = useState<number | null>(null);
  const at = fitPoints([...markers.map((m) => [m.lat, m.lng] as [number, number]), ...lines.flatMap((l) => l.points)]);
  return (
    <div className="relative h-full w-full" data-map="schematic">
      <svg viewBox={`0 0 ${BOX.width} ${BOX.height}`} preserveAspectRatio="xMidYMid meet" className="absolute inset-0 h-full w-full text-route" aria-hidden="true">
        {lines.map((l, i) => (
          <polyline
            key={i}
            points={l.points.map((p) => at(p).join(",")).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={l.dashed ? DASH.join(" ") : undefined}
            strokeOpacity={l.light ? 0.5 : 1}
          />
        ))}
      </svg>
      {markers.map((m, i) => {
        const [x, y] = at([m.lat, m.lng]);
        return (
          <span key={i} className="absolute z-[1] -translate-x-1/2 -translate-y-1/2" style={{ left: `${(x / BOX.width) * 100}%`, top: `${(y / BOX.height) * 100}%` }}>
            <MarkerButton m={m} open={open === i} onClick={() => setOpen(open === i ? null : i)} />
          </span>
        );
      })}
    </div>
  );
}
