import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";
import { zoneNorth, type MapZone } from "@/lib/zones/model";
import { AppleMap } from "./apple-map";

// A recording stand-in for MapKit JS: annotations keep their factory's
// element (as MapKit puts it on the map), overlays keep their style.
const mk = vi.hoisted(() => {
  const state = {
    annotations: [] as { coordinate: { latitude: number; longitude: number }; element: HTMLElement; options: Record<string, unknown> }[],
    overlays: [] as { points?: unknown[]; style: Record<string, unknown>; center?: { latitude: number; longitude: number }; radius?: number; options?: Record<string, unknown> }[],
    shown: [] as unknown[],
    centred: [] as unknown[],
    maps: [] as { colorScheme: string; mapType: string; destroyed: boolean; region?: { span: { latitudeDelta: number } }; fire(type: string): void; listeners: Record<string, (() => void)[]>; annotationForCluster?: (c: unknown) => { element: HTMLElement } | undefined }[],
    throwOnMap: false,
    /** MapKit refuses to make a circle overlay, or to add a zone's name annotation. */
    throwOnCircle: false,
    throwOnZoneLabel: false,
  };
  class Coordinate {
    constructor(
      public latitude: number,
      public longitude: number,
    ) {}
  }
  class Annotation {
    element: HTMLElement;
    constructor(
      public coordinate: Coordinate,
      factory: () => HTMLElement,
      public options: Record<string, unknown> = {},
    ) {
      this.element = factory();
    }
  }
  class Map {
    colorScheme: string;
    mapType: string;
    destroyed = false;
    region?: { span: { latitudeDelta: number } };
    listeners: Record<string, (() => void)[]> = {};
    container: HTMLElement;
    constructor(parent: HTMLElement, o: { colorScheme: string; mapType?: string }) {
      if (state.throwOnMap) throw new Error("no WebGL");
      this.container = parent;
      this.colorScheme = o.colorScheme;
      this.mapType = o.mapType ?? "standard";
      state.maps.push(this);
    }
    addAnnotation(a: Annotation & { element: HTMLElement }) {
      if (state.throwOnZoneLabel && a.element.querySelector("[data-testid='zone-label']")) throw new Error("annotation refused");
      state.annotations.push(a);
      this.container.appendChild(a.element);
    }
    removeAnnotation(a: Annotation) {
      state.annotations = state.annotations.filter((x) => x !== a);
      a.element.remove();
    }
    addOverlay(o: { points: unknown[]; style: Record<string, unknown> }) {
      state.overlays.push(o);
    }
    removeOverlay(o: unknown) {
      state.overlays = state.overlays.filter((x) => x !== o);
    }
    showItems(items: unknown[], o: unknown) {
      state.shown.push({ items, o });
    }
    setCenterAnimated(c: unknown) {
      state.centred.push(c);
    }
    setRegionAnimated() {}
    addEventListener(type: string, cb: () => void) {
      (this.listeners[type] ??= []).push(cb);
    }
    removeEventListener(type: string, cb: () => void) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((x) => x !== cb);
    }
    fire(type: string) {
      for (const cb of [...(this.listeners[type] ?? [])]) cb();
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const ns = {
    Map,
    Annotation,
    Coordinate,
    CoordinateSpan: class {
      constructor(
        public latitudeDelta: number,
        public longitudeDelta: number,
      ) {}
    },
    CoordinateRegion: class {},
    Padding: class {
      constructor(...v: number[]) {
        Object.assign(this, { v });
      }
    },
    PolylineOverlay: class {
      style: Record<string, unknown>;
      constructor(
        public points: unknown[],
        o: { style: { o: Record<string, unknown> } },
      ) {
        this.style = o.style.o;
      }
    },
    CircleOverlay: class {
      style: Record<string, unknown>;
      constructor(
        public center: { latitude: number; longitude: number },
        public radius: number,
        public options: { style: { o: Record<string, unknown> }; enabled?: boolean },
      ) {
        if (state.throwOnCircle) throw new Error("no circles here");
        this.style = options.style.o;
      }
    },
    Style: class {
      constructor(public o: Record<string, unknown>) {}
    },
    FeatureVisibility: { Hidden: "hidden" },
  };
  return { state, ns, fail: { cb: null as null | (() => void) } };
});

vi.mock("./mapkit-loader", () => ({
  loadMapKit: vi.fn(async () => mk.ns),
  onMapKitFailure: vi.fn((cb: () => void) => {
    mk.fail.cb = cb;
    return () => {};
  }),
}));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const marker = (o: Partial<MapMarker>): MapMarker => ({
  truckId: "T1",
  unit: "1041",
  lat: 41,
  lng: -100,
  headingDeg: null,
  speedMph: 0,
  tone: "ok",
  layer: "loads",
  loadId: "L1",
  label: "1041",
  stale: false,
  ...o,
} as MapMarker);

const base = {
  markers: [marker({}), marker({ truckId: "T2", unit: "2002", lat: 35, lng: -90, loadId: null, layer: "free", tone: "idle", label: "2002" })],
  route: null,
  layer: "all" as const,
  selectedLoadId: "L1",
  hrefFor: { L1: "/live?id=L1" },
  truckHrefFor: { T2: "/live?layer=free&truck=T2" },
};

beforeEach(() => {
  mk.state.annotations = [];
  mk.state.overlays = [];
  mk.state.shown = [];
  mk.state.centred = [];
  mk.state.maps = [];
  mk.state.throwOnMap = false;
  mk.state.throwOnCircle = false;
  mk.state.throwOnZoneLabel = false;
  push.mockClear();
  clearZoneTokens();
});

const ZONE_TOKENS = ["--zone-yard", "--zone-shop", "--zone-restricted"];
function setZoneTokens(c: [string, string, string]) {
  ZONE_TOKENS.forEach((t, i) => document.documentElement.style.setProperty(t, c[i]));
}
function clearZoneTokens() {
  for (const t of ZONE_TOKENS) document.documentElement.style.removeProperty(t);
  document.documentElement.removeAttribute("data-theme");
}
const zone = (o: Partial<MapZone> = {}): MapZone => ({ id: "Z1", name: "Main yard", kind: "yard", lat: 41, lng: -100, radiusM: 500, ...o });
const circles = () => mk.state.overlays.filter((o) => o.center);
const labels = () => mk.state.annotations.filter((a) => a.element.querySelector("[data-testid='zone-label']"));

describe("AppleMap", () => {
  it("draws the same marker buttons as the MapLibre map, fits once, and navigates on click", async () => {
    const onFail = vi.fn();
    const { rerender } = render(<AppleMap {...base} onFail={onFail} />);
    await waitFor(() => expect(screen.getAllByTestId("truck-marker")).toHaveLength(2));
    const [load, free] = screen.getAllByTestId("truck-marker");
    expect(load).toHaveAttribute("aria-pressed", "true");
    expect(load).toHaveAttribute("data-tone", "ok");
    expect(load.className).toContain("ring-4");
    expect(free).toHaveTextContent("2002");
    expect(free).toHaveAttribute("aria-label", "Truck 2002 · free");
    expect(mk.state.shown).toHaveLength(1);
    load.click();
    expect(push).toHaveBeenCalledWith("/live?id=L1", { scroll: false });
    free.click();
    expect(push).toHaveBeenCalledWith("/live?layer=free&truck=T2", { scroll: false });
    // A refresh moves markers in place and keeps the user's view.
    rerender(<AppleMap {...base} markers={[marker({ lat: 42 }), base.markers[1]]} onFail={onFail} />);
    await waitFor(() => expect(mk.state.annotations[0].coordinate.latitude).toBe(42));
    expect(mk.state.shown).toHaveLength(1);
    // Another layer fits to its own trucks once (fix wave 1115, item 8); its refresh does not.
    rerender(<AppleMap {...base} markers={[marker({ lat: 42 })]} layer="loads" onFail={onFail} />);
    await waitFor(() => expect(screen.getAllByTestId("truck-marker")).toHaveLength(1));
    expect(mk.state.shown).toHaveLength(2);
    rerender(<AppleMap {...base} markers={[marker({ lat: 42.5 })]} layer="loads" onFail={onFail} />);
    await waitFor(() => expect(mk.state.annotations[0].coordinate.latitude).toBe(42.5));
    expect(mk.state.shown).toHaveLength(2);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("draws the route solid then dashed, with the destination, and centres on a chosen truck", async () => {
    const route = { travelled: [[-100, 41], [-99, 41]] as [number, number][], remaining: [[-99, 41], [-95, 40]] as [number, number][], destination: [-95, 40] as [number, number] };
    render(<AppleMap {...base} route={route} selectedTruckId="T2" onFail={vi.fn()} />);
    await waitFor(() => expect(mk.state.overlays).toHaveLength(2));
    expect(mk.state.overlays[0].style).toMatchObject({ lineWidth: 2.5, lineDash: [] });
    expect(mk.state.overlays[1].style).toMatchObject({ lineWidth: 2.5, lineDash: [3, 6] });
    expect(screen.getByTestId("route-destination")).toBeInTheDocument();
    expect(mk.state.centred).toEqual([{ latitude: 35, longitude: -90 }]);
  });

  it("calls onFail when the map cannot be made or MapKit fails later", async () => {
    mk.state.throwOnMap = true;
    const onFail = vi.fn();
    render(<AppleMap {...base} onFail={onFail} />);
    await waitFor(() => expect(onFail).toHaveBeenCalledTimes(1));
    mk.state.throwOnMap = false;
    const later = vi.fn();
    render(<AppleMap {...base} onFail={later} />);
    await waitFor(() => expect(mk.state.maps).toHaveLength(1));
    mk.fail.cb?.();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it("lets MapKit cluster truck markers on the truck layers (never a load's marker or the chosen truck) and draws the cluster as a count badge", async () => {
    const trucks = [marker({}), marker({ truckId: "T2", unit: "2002", loadId: null, layer: "free" }), marker({ truckId: "T3", unit: "3003", loadId: null, layer: "all" })];
    const { rerender } = render(<AppleMap {...base} markers={trucks} selectedTruckId="T3" onFail={vi.fn()} />);
    await waitFor(() => expect(mk.state.annotations).toHaveLength(3));
    const ids = () => mk.state.annotations.map((a) => (a as unknown as { clusteringIdentifier?: string | null }).clusteringIdentifier ?? a.options.clusteringIdentifier);
    expect(ids()).toEqual([null, "trucks", null]);
    rerender(<AppleMap {...base} markers={trucks} selectedTruckId={null} onFail={vi.fn()} />);
    await waitFor(() => expect(ids()).toEqual([null, "trucks", "trucks"]));
    const members = mk.state.annotations.slice(1);
    const cluster = mk.state.maps[0].annotationForCluster!({ coordinate: { latitude: 35, longitude: -90 }, memberAnnotations: members });
    const badge = cluster!.element.querySelector("button")!;
    expect(badge).toHaveAttribute("data-testid", "truck-cluster");
    expect(badge).toHaveTextContent("2");
    expect(cluster!.element.style.zIndex).toBe("1");
    badge.click();
    expect(mk.state.shown.at(-1)).toMatchObject({ items: members });
  });

  it("Map type: standard by default; Satellite is MapKit's hybrid type, switched in place without moving the view", async () => {
    const hrefs = { standard: "/live?layer=all", satellite: "/live?layer=all&map=satellite" };
    const { rerender } = render(<AppleMap {...base} mapTypeHref={hrefs} onFail={vi.fn()} />);
    await waitFor(() => expect(mk.state.maps).toHaveLength(1));
    expect(mk.state.maps[0].mapType).toBe("standard");
    const nav = screen.getByRole("navigation", { name: "Map type" });
    const map = screen.getByRole("link", { name: "Map" });
    const sat = screen.getByRole("link", { name: "Satellite" });
    expect(nav).toContainElement(sat);
    expect(map).toHaveAttribute("aria-current", "true");
    expect(sat).toHaveAttribute("href", "/live?layer=all&map=satellite");
    await waitFor(() => expect(mk.state.shown).toHaveLength(1));
    rerender(<AppleMap {...base} mapType="satellite" mapTypeHref={hrefs} onFail={vi.fn()} />);
    await waitFor(() => expect(mk.state.maps[0].mapType).toBe("hybrid"));
    expect(screen.getByRole("link", { name: "Satellite" })).toHaveAttribute("aria-current", "true");
    // Same map, same view: no new map, no new fit.
    expect(mk.state.maps).toHaveLength(1);
    expect(mk.state.shown).toHaveLength(1);
  });

  it("starts in the remembered type (the URL's) and shows no control without its links", async () => {
    render(<AppleMap {...base} mapType="satellite" onFail={vi.fn()} />);
    await waitFor(() => expect(mk.state.maps).toHaveLength(1));
    expect(mk.state.maps[0].mapType).toBe("hybrid");
    expect(screen.queryByRole("navigation", { name: "Map type" })).toBeNull();
  });

  describe("zones", () => {
    it("draws one circle per zone with the radius, token colours and no interaction", async () => {
      setZoneTokens(["#111111", "#222222", "#333333"]);
      const zones = [zone(), zone({ id: "Z2", kind: "restricted", lat: 35, lng: -90, radiusM: 800 })];
      render(<AppleMap {...base} zones={zones} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()).toHaveLength(2));
      const [a, b] = circles();
      expect(a.center).toEqual({ latitude: 41, longitude: -100 });
      expect(a.radius).toBe(500);
      expect(a.options).toMatchObject({ enabled: false });
      expect(a.style).toMatchObject({ strokeColor: "#111111", fillColor: "#111111", strokeOpacity: 0.9, lineWidth: 1.5, fillOpacity: 0.12 });
      expect(b.radius).toBe(800);
      expect(b.style).toMatchObject({ strokeColor: "#333333", fillColor: "#333333", fillOpacity: 0.18 });
    });

    it("omits the colour keys when a token is missing", async () => {
      render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()).toHaveLength(1));
      expect(circles()[0].style).not.toHaveProperty("strokeColor");
      expect(circles()[0].style).not.toHaveProperty("fillColor");
    });

    it("draws a label per zone at the north point, below the trucks and not clickable", async () => {
      render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(labels()).toHaveLength(1));
      const l = labels()[0];
      expect(l.element).toHaveTextContent("Main yard");
      expect(l.coordinate.latitude).toBeGreaterThan(41);
      expect(l.coordinate.longitude).toBeCloseTo(-100, 5);
      expect(l.options).toMatchObject({ enabled: false, calloutEnabled: false, animates: false, displayPriority: 250 });
      expect(Number(l.options.displayPriority)).toBeLessThan(1000);
      const north = zoneNorth(zone());
      expect(l.coordinate).toEqual({ latitude: north.lat, longitude: north.lng });
      expect(l.element.style.zIndex).toBe("");
      expect(l.element.classList.contains("pointer-events-none")).toBe(true);
    });

    it("hides labels while zoomed out and shows them after region-change-end", async () => {
      const { rerender } = render(<AppleMap {...base} zones={[]} onFail={vi.fn()} />);
      await waitFor(() => expect(mk.state.maps).toHaveLength(1));
      const map = mk.state.maps[0];
      map.region = { span: { latitudeDelta: 26 } };
      rerender(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(labels()).toHaveLength(1));
      const hidden = () => labels()[0].element.style.display === "none";
      expect(hidden()).toBe(true);
      map.region = { span: { latitudeDelta: 1.5 } };
      map.fire("region-change-end");
      expect(hidden()).toBeFalsy();
      map.region = { span: { latitudeDelta: 1.6 } };
      map.fire("region-change-end");
      expect(hidden()).toBe(true);
    });

    it("shows labels on a map without a region and removes everything on unmount", async () => {
      const { unmount } = render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(labels()).toHaveLength(1));
      expect(labels()[0].element.style.display).not.toBe("none");
      expect(mk.state.maps[0].listeners["region-change-end"]).toHaveLength(1);
      unmount();
      expect(circles()).toHaveLength(0);
      expect(labels()).toHaveLength(0);
      expect(mk.state.maps[0].listeners["region-change-end"]).toHaveLength(0);
    });

    it("a new zones prop removes the old overlays and labels", async () => {
      const { rerender } = render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()).toHaveLength(1));
      rerender(<AppleMap {...base} zones={[zone({ id: "Z9", name: "Shop", kind: "shop", radiusM: 300 })]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()[0].radius).toBe(300));
      expect(circles()).toHaveLength(1);
      expect(labels()).toHaveLength(1);
      expect(labels()[0].element).toHaveTextContent("Shop");
      expect(mk.state.maps[0].listeners["region-change-end"]).toHaveLength(1);
      rerender(<AppleMap {...base} zones={[]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()).toHaveLength(0));
      expect(labels()).toHaveLength(0);
    });

    it("same content in a new array creates no new overlays or labels", async () => {
      const { rerender } = render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()).toHaveLength(1));
      const circle = circles()[0];
      const label = labels()[0];
      rerender(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      expect(circles()[0]).toBe(circle);
      expect(labels()[0]).toBe(label);
    });

    it("a renamed zone updates its label", async () => {
      const { rerender } = render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(labels()).toHaveLength(1));
      rerender(<AppleMap {...base} zones={[zone({ name: "North yard" })]} onFail={vi.fn()} />);
      await waitFor(() => expect(labels()[0].element).toHaveTextContent("North yard"));
      expect(labels()).toHaveLength(1);
    });

    it("re-colours zones on a theme change", async () => {
      setZoneTokens(["#111111", "#222222", "#333333"]);
      render(<AppleMap {...base} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()).toHaveLength(1));
      expect(circles()[0].style.strokeColor).toBe("#111111");
      setZoneTokens(["#abcdef", "#222222", "#333333"]);
      document.documentElement.setAttribute("data-theme", "dark");
      await waitFor(() => expect(circles()[0]?.style.strokeColor).toBe("#abcdef"));
      expect(circles()).toHaveLength(1);
      expect(labels()).toHaveLength(1);
    });

    it("fits to the trucks only, and zones sit under the route", async () => {
      const route = { travelled: [[-100, 41], [-99, 41]] as [number, number][], remaining: [] as [number, number][], destination: null };
      render(<AppleMap {...base} route={route} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(mk.state.overlays).toHaveLength(2));
      expect(mk.state.overlays[0].center).toBeDefined();
      expect(mk.state.shown).toHaveLength(1);
      const items = (mk.state.shown[0] as { items: { element: HTMLElement }[] }).items;
      expect(items).toHaveLength(2);
      for (const i of items) expect(i.element.querySelector("[data-testid='truck-marker']")).not.toBeNull();
    });

    it("a zones-only change keeps the route's polyline after the circles", async () => {
      const route = { travelled: [[-100, 41], [-99, 41]] as [number, number][], remaining: [] as [number, number][], destination: null };
      const { rerender } = render(<AppleMap {...base} route={route} zones={[zone()]} onFail={vi.fn()} />);
      await waitFor(() => expect(mk.state.overlays).toHaveLength(2));
      rerender(<AppleMap {...base} route={route} zones={[zone({ radiusM: 900 })]} onFail={vi.fn()} />);
      await waitFor(() => expect(circles()[0].radius).toBe(900));
      expect(mk.state.overlays).toHaveLength(2);
      expect(mk.state.overlays[0].center).toBeDefined();
      expect(mk.state.overlays[1].points).toBeDefined();
    });

    it("a MapKit refusal while drawing zones draws none, logs once and leaves the map working", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        mk.state.throwOnCircle = true;
        const onFail = vi.fn();
        const zones = [zone(), zone({ id: "Z2", name: "Shop", kind: "shop", lat: 35, lng: -90 })];
        const { rerender } = render(<AppleMap {...base} zones={zones} onFail={onFail} />);
        await waitFor(() => expect(screen.getAllByTestId("truck-marker")).toHaveLength(2));
        await waitFor(() => expect(log).toHaveBeenCalled());
        // One line, and no React error on top of it (React logs one through console.error too).
        expect(log.mock.calls).toEqual([["[live] zones not drawn:", "no circles here"]]);
        expect(circles()).toHaveLength(0);
        expect(labels()).toHaveLength(0);
        expect(onFail).not.toHaveBeenCalled();
        // The trucks still work, and the next zones are drawn once MapKit takes them.
        screen.getAllByTestId("truck-marker")[1].click();
        expect(push).toHaveBeenCalledWith("/live?layer=free&truck=T2", { scroll: false });
        mk.state.throwOnCircle = false;
        rerender(<AppleMap {...base} zones={[zone({ radiusM: 900 })]} onFail={onFail} />);
        await waitFor(() => expect(circles()).toHaveLength(1));
        expect(labels()).toHaveLength(1);
        expect(log).toHaveBeenCalledTimes(1);
        expect(onFail).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });

    it("a refusal halfway through takes off the zone items already added", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const route = { travelled: [[-100, 41], [-99, 41]] as [number, number][], remaining: [] as [number, number][], destination: null };
        const onFail = vi.fn();
        const { rerender } = render(<AppleMap {...base} route={route} zones={[zone()]} onFail={onFail} />);
        await waitFor(() => expect(circles()).toHaveLength(1));
        // The circles go on, then MapKit refuses a name: no circle is left behind, the route and trucks stay.
        mk.state.throwOnZoneLabel = true;
        rerender(<AppleMap {...base} route={route} zones={[zone(), zone({ id: "Z2", name: "Shop", kind: "shop", lat: 35, lng: -90 })]} onFail={onFail} />);
        await waitFor(() => expect(log).toHaveBeenCalledTimes(1));
        expect(log).toHaveBeenCalledWith("[live] zones not drawn:", "annotation refused");
        expect(circles()).toHaveLength(0);
        expect(labels()).toHaveLength(0);
        expect(mk.state.overlays.filter((o) => o.points)).toHaveLength(1);
        expect(screen.getAllByTestId("truck-marker")).toHaveLength(2);
        expect(onFail).not.toHaveBeenCalled();
      } finally {
        log.mockRestore();
      }
    });

    it("unselected truck holders sit at z-index 1 (above the labels, below the map's controls), the selected one at 20", async () => {
      const { rerender } = render(<AppleMap {...base} onFail={vi.fn()} />);
      await waitFor(() => expect(screen.getAllByTestId("truck-marker")).toHaveLength(2));
      const [load, free] = screen.getAllByTestId("truck-marker");
      expect(load.parentElement!.style.zIndex).toBe("20");
      expect(free.parentElement!.style.zIndex).toBe("1");
      // Choosing another marker swaps them.
      rerender(<AppleMap {...base} selectedLoadId={null} selectedTruckId="T2" onFail={vi.fn()} />);
      await waitFor(() => expect(free.parentElement!.style.zIndex).toBe("20"));
      expect(load.parentElement!.style.zIndex).toBe("1");
    });
  });
});

