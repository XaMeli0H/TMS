import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";
import { AppleMap } from "./apple-map";

// A recording stand-in for MapKit JS: annotations keep their factory's
// element (as MapKit puts it on the map), overlays keep their style.
const mk = vi.hoisted(() => {
  const state = {
    annotations: [] as { coordinate: { latitude: number; longitude: number }; element: HTMLElement; options: Record<string, unknown> }[],
    overlays: [] as { points: unknown[]; style: Record<string, unknown> }[],
    shown: [] as unknown[],
    centred: [] as unknown[],
    maps: [] as { colorScheme: string; mapType: string; destroyed: boolean; annotationForCluster?: (c: unknown) => { element: HTMLElement } | undefined }[],
    throwOnMap: false,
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
    container: HTMLElement;
    constructor(parent: HTMLElement, o: { colorScheme: string; mapType?: string }) {
      if (state.throwOnMap) throw new Error("no WebGL");
      this.container = parent;
      this.colorScheme = o.colorScheme;
      this.mapType = o.mapType ?? "standard";
      state.maps.push(this);
    }
    addAnnotation(a: Annotation & { element: HTMLElement }) {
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
  push.mockClear();
});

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
});

