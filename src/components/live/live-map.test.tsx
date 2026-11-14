import "@testing-library/jest-dom/vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";

// A recording stand-in for maplibre-gl: counts constructor calls, keeps the
// event handlers so a test can fire "error", and records marker elements.
const lib = vi.hoisted(() => {
  const state = {
    throwOnCreate: false,
    created: 0,
    removed: 0,
    maps: [] as { handlers: Record<string, ((e?: unknown) => void)[]>; fire: (t: string, e?: unknown) => void }[],
    markers: [] as { el: HTMLElement; lngLat: [number, number] | null; removed: boolean }[],
  };
  class FakeMap {
    handlers: Record<string, ((e?: unknown) => void)[]> = {};
    container: HTMLElement;
    constructor(o: { container: HTMLElement }) {
      if (state.throwOnCreate) throw new Error("WebGL is not supported");
      state.created++;
      this.container = o.container;
      state.maps.push(this);
    }
    on(t: string, f: (e?: unknown) => void) {
      (this.handlers[t] ??= []).push(f);
      return this;
    }
    off() {
      return this;
    }
    fire(t: string, e?: unknown) {
      for (const f of this.handlers[t] ?? []) f(e);
    }
    addControl() {
      return this;
    }
    remove() {
      state.removed++;
    }
    getSource() {
      return undefined;
    }
    getLayer() {
      return undefined;
    }
    addSource() {
      return this;
    }
    addLayer() {
      return this;
    }
    setPaintProperty() {
      return this;
    }
    isStyleLoaded() {
      return false;
    }
    fitBounds() {
      return this;
    }
    jumpTo() {
      return this;
    }
    setStyle() {
      return this;
    }
  }
  class FakeMarker {
    rec: { el: HTMLElement; lngLat: [number, number] | null; removed: boolean };
    constructor(o: { element: HTMLElement }) {
      this.rec = { el: o.element, lngLat: null, removed: false };
      state.markers.push(this.rec);
    }
    setLngLat(p: [number, number]) {
      this.rec.lngLat = p;
      return this;
    }
    addTo(map: FakeMap) {
      map.container.appendChild(this.rec.el);
      return this;
    }
    remove() {
      this.rec.removed = true;
      this.rec.el.remove();
      return this;
    }
  }
  class FakeBounds {
    extend() {
      return this;
    }
  }
  class FakeAttribution {}
  const setWorkerUrl = vi.fn();
  return { state, FakeMap, FakeMarker, FakeBounds, FakeAttribution, setWorkerUrl };
});

vi.mock("maplibre-gl", () => ({ Map: lib.FakeMap, Marker: lib.FakeMarker, LngLatBounds: lib.FakeBounds, AttributionControl: lib.FakeAttribution, setWorkerUrl: lib.setWorkerUrl }));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { LiveMap } from "./live-map";

const marker = (n: number, o: Partial<MapMarker> = {}): MapMarker => ({
  truckId: `T${n}`,
  unit: `10${n}`,
  lat: 40 + n,
  lng: -90 - n,
  headingDeg: 0,
  speedMph: 60,
  tone: "ok",
  layer: "loads",
  loadId: `L${n}`,
  label: `10${n} · 60 mph`,
  stale: false,
  ...o,
});
const five = [marker(1), marker(2, { tone: "warn" }), marker(3, { tone: "bad" }), marker(4), marker(5)];
const hrefFor = Object.fromEntries(five.map((m) => [m.loadId!, `/live?id=${m.loadId}`]));
const props = { markers: five, route: null, layer: "loads" as const, selectedLoadId: null, hrefFor };

let online = true;
beforeEach(() => {
  lib.state.throwOnCreate = false;
  lib.state.created = 0;
  lib.state.removed = 0;
  lib.state.maps.length = 0;
  lib.state.markers.length = 0;
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  push.mockClear();
});

describe("LiveMap", () => {
  it("falls back to the schematic when the map constructor throws, keeping one DOM marker per truck", async () => {
    lib.state.throwOnCreate = true;
    render(<LiveMap {...props} />);
    expect(await screen.findByText("Map tiles are unavailable. Positions are drawn schematically.")).toBeInTheDocument();
    const buttons = screen.getAllByTestId("truck-marker");
    expect(buttons).toHaveLength(5);
    expect(buttons.map((b) => b.dataset.tone)).toEqual(["ok", "warn", "bad", "ok", "ok"]);
    // A marker is a named button; choosing it opens its load through the list's link.
    expect(buttons[1]).toHaveAccessibleName(/102/);
    act(() => buttons[1].click());
    expect(push).toHaveBeenCalledWith("/live?id=L2", { scroll: false });
  });

  it("falls back on a tile error event and when offline", async () => {
    const { unmount } = render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    act(() => lib.state.maps[0].fire("error", { error: new Error("tile 404") }));
    expect(await screen.findByText("Map tiles are unavailable. Positions are drawn schematically.")).toBeInTheDocument();
    expect(lib.state.removed).toBe(1);
    expect(screen.getAllByTestId("truck-marker")).toHaveLength(5);
    unmount();

    online = false;
    render(<LiveMap {...props} />);
    expect(await screen.findByText("You are offline. Positions are drawn schematically.")).toBeInTheDocument();
    expect(lib.state.created).toBe(1);
    expect(screen.getAllByTestId("truck-marker")).toHaveLength(5);
  });

  it("never re-creates the map when markers change", async () => {
    const { rerender } = render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    // The bundled worker's own URL, not one next to the (bundled) module.
    expect(lib.setWorkerUrl).toHaveBeenCalledWith(expect.stringMatching(/maplibre-gl-worker\.mjs/));
    await waitFor(() => expect(lib.state.markers).toHaveLength(5));
    const moved = five.map((m) => ({ ...m, lat: m.lat + 0.5 }));
    rerender(<LiveMap {...props} markers={moved.slice(0, 4)} selectedLoadId="L1" />);
    await waitFor(() => expect(lib.state.markers.filter((m) => !m.removed)).toHaveLength(4));
    expect(lib.state.created).toBe(1);
    // Moved in place: still five marker objects created in all, the fifth removed.
    expect(lib.state.markers).toHaveLength(5);
    expect(lib.state.markers[0].lngLat).toEqual([-91, 41.5]);
    expect(lib.state.markers[0].el).toHaveAttribute("aria-pressed", "true");
  });

  it("shows only the chosen layer's markers; the free layer's trucks open no load", async () => {
    const markers = [marker(1), marker(8, { layer: "free", loadId: null, tone: "idle", label: "108 · 0 mph" })];
    lib.state.throwOnCreate = true;
    const { rerender } = render(<LiveMap {...props} markers={markers} />);
    await screen.findByText(/Positions are drawn schematically/);
    expect(screen.getAllByTestId("truck-marker").map((b) => b.dataset.unit)).toEqual(["101"]);
    rerender(<LiveMap {...props} markers={markers} layer="free" />);
    const [freeTruck] = screen.getAllByTestId("truck-marker");
    expect(freeTruck.dataset.unit).toBe("108");
    expect(freeTruck).toHaveAttribute("aria-disabled", "true");
    act(() => freeTruck.click());
    expect(push).not.toHaveBeenCalled();
  });

  it("removes the map on unmount (Strict Mode's second mount makes exactly one more)", async () => {
    const { unmount } = render(<LiveMap {...props} />, { reactStrictMode: true });
    await waitFor(() => expect(lib.state.created).toBe(1));
    unmount();
    expect(lib.state.removed).toBe(1);
  });
});
