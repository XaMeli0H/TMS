// Loads MapKit JS from Apple's CDN in the browser, once per page view, and
// initialises it with an authorizationCallback that fetches a short-lived
// token from /api/maps/token. Resolves with the `mapkit` namespace when
// MapKit reports "Initialized"; rejects when the script fails, the token
// cannot be had, MapKit reports an error, or nothing happens within the
// timeout. A failure after that (a token refresh refused, the daily quota)
// is told to every onMapKitFailure listener. No secret ever reaches the
// browser: the token is the only thing fetched.

/** The core bundle, latest version (`mk/x`), with the map libraries loaded by data-libraries (developer.apple.com, "Loading the latest version of MapKit JS"). */
export const MAPKIT_SRC = "https://cdn.apple-mapkit.com/mk/x/mapkit.core.js";
export const MAPKIT_LIBRARIES = "full-map";
export const TOKEN_URL = "/api/maps/token";
/** Script, libraries, token and authorization together; after this the MapLibre map takes over. */
export const LOAD_TIMEOUT_MS = 10_000;
const CALLBACK = "__tmsMapKitLoaded";

// The small part of MapKit JS the live map uses (no type package: no new dependency).
export type MkCoordinate = { latitude: number; longitude: number };
export type MkAnnotation = {
  coordinate: MkCoordinate;
  element?: HTMLElement;
  /** Annotations that collide and share one identifier fold into a cluster; null never clusters. */
  clusteringIdentifier?: string | null;
  /** A cluster annotation's members. */
  memberAnnotations?: MkAnnotation[] | null;
};
export type MkOverlay = { style: unknown };
export type MkMap = {
  colorScheme: string;
  /** "standard", "hybrid", … (MapKit's Map.MapTypes values). */
  mapType?: string;
  addAnnotation(a: MkAnnotation): void;
  removeAnnotation(a: MkAnnotation): void;
  addOverlay(o: MkOverlay): void;
  removeOverlay(o: MkOverlay): void;
  showItems(items: (MkAnnotation | MkOverlay)[], options?: Record<string, unknown>): unknown;
  setCenterAnimated(c: MkCoordinate, animated?: boolean): void;
  setRegionAnimated(r: unknown, animated?: boolean): void;
  /** Called for each cluster MapKit makes; the annotation returned draws it (undefined: MapKit's default). */
  annotationForCluster?: ((cluster: MkAnnotation) => MkAnnotation | undefined) | null;
  /** The visible region; its latitudeDelta tells the zoom. */
  region?: { span?: { latitudeDelta: number } };
  addEventListener?(type: string, cb: () => void): void;
  removeEventListener?(type: string, cb: () => void): void;
  destroy(): void;
};
type ConfigEvent = { status?: string };
export type MapKit = {
  init(o: { authorizationCallback: (done: (token: string) => void) => void; language?: string }): void;
  addEventListener(type: "configuration-change" | "error", cb: (e: ConfigEvent) => void): void;
  Map: new (parent: HTMLElement, options?: Record<string, unknown>) => MkMap;
  Coordinate: new (latitude: number, longitude: number) => MkCoordinate;
  CoordinateSpan: new (latitudeDelta: number, longitudeDelta: number) => unknown;
  CoordinateRegion: new (center: MkCoordinate, span: unknown) => unknown;
  Padding: new (top: number, right: number, bottom: number, left: number) => unknown;
  Annotation: new (c: MkCoordinate, factory: () => HTMLElement, options?: Record<string, unknown>) => MkAnnotation;
  PolylineOverlay: new (points: MkCoordinate[], options?: { style?: unknown }) => MkOverlay;
  CircleOverlay: new (center: MkCoordinate, radius: number, options?: { style?: unknown; enabled?: boolean }) => MkOverlay;
  Style: new (o: Record<string, unknown>) => unknown;
  FeatureVisibility?: { Hidden: string };
};

let pending: Promise<MapKit> | null = null;
let failedLater = false;
const listeners = new Set<() => void>();

/** Calls `cb` when MapKit fails after it was ready (at once if it already has); returns the unsubscribe. */
export function onMapKitFailure(cb: () => void): () => void {
  if (failedLater) {
    cb();
    return () => {};
  }
  listeners.add(cb);
  return () => listeners.delete(cb);
}

async function fetchToken(): Promise<string> {
  const res = await fetch(TOKEN_URL, { cache: "no-store", credentials: "same-origin" });
  const text = res.ok ? (await res.text()).trim() : "";
  // A token is three base64url parts; anything else (a login page after a redirect) is a failure.
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(text)) throw new Error("token");
  return text;
}

function start(timeoutMs: number): Promise<MapKit> {
  return new Promise<MapKit>((resolve, reject) => {
    let settled = false;
    const settle = (mk: MapKit | null) => {
      if (settled) {
        // After the first answer, only a failure matters: the map on screen gives way.
        if (!mk && !failedLater) {
          failedLater = true;
          for (const cb of [...listeners]) cb();
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (mk) resolve(mk);
      else reject(new Error("MapKit unavailable"));
    };
    const timer = setTimeout(() => settle(null), timeoutMs);
    const w = window as unknown as Record<string, unknown>;
    w[CALLBACK] = () => {
      const mk = w.mapkit as MapKit | undefined;
      if (!mk || typeof mk.init !== "function" || typeof mk.Map !== "function") return settle(null);
      try {
        mk.addEventListener("configuration-change", (e) => {
          if (e.status === "Initialized" || e.status === "Refreshed") settle(mk);
        });
        mk.addEventListener("error", () => settle(null));
        mk.init({
          language: "en-US",
          authorizationCallback: (done) => {
            fetchToken().then(done, () => settle(null));
          },
        });
      } catch {
        settle(null);
      }
    };
    const s = document.createElement("script");
    s.src = MAPKIT_SRC;
    s.crossOrigin = "anonymous";
    s.async = true;
    s.dataset.callback = CALLBACK;
    s.dataset.libraries = MAPKIT_LIBRARIES;
    s.addEventListener("error", () => settle(null));
    document.head.appendChild(s);
  });
}

/** MapKit JS, loaded and authorised once per page view; a rejection is final for the page view. */
export function loadMapKit(timeoutMs: number = LOAD_TIMEOUT_MS): Promise<MapKit> {
  pending ??= start(timeoutMs);
  return pending;
}

/** Tests only: forget the page view's MapKit. */
export function resetMapKitForTests(): void {
  pending = null;
  failedLater = false;
  listeners.clear();
  delete (window as unknown as Record<string, unknown>)[CALLBACK];
}
