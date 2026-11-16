import "@testing-library/jest-dom/vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";

// A recording stand-in for maplibre-gl: counts constructor calls, keeps the
// event handlers so a test can fire "error", and records marker elements.
const lib = vi.hoisted(() => {
  const state = {
    throwOnCreate: false,
    attempts: 0,
    created: 0,
    removed: 0,
    /** Instances alive now, and the most ever alive at once. */
    alive: 0,
    maxAlive: 0,
    styles: [] as string[],
    maps: [] as { handlers: Record<string, ((e?: unknown) => void)[]>; fire: (t: string, e?: unknown) => void; style: string }[],
    markers: [] as { el: HTMLElement; lngLat: [number, number] | null; removed: boolean }[],
    jumps: [] as unknown[],
    fits: [] as unknown[],
  };
  class FakeMap {
    handlers: Record<string, ((e?: unknown) => void)[]> = {};
    container: HTMLElement;
    style: string;
    constructor(o: { container: HTMLElement; style: string }) {
      state.attempts++;
      if (state.throwOnCreate) throw new Error("WebGL is not supported");
      state.created++;
      state.alive++;
      state.maxAlive = Math.max(state.maxAlive, state.alive);
      this.container = o.container;
      this.style = o.style;
      state.maps.push(this);
    }
    on(t: string, f: (e?: unknown) => void) {
      (this.handlers[t] ??= []).push(f);
      return this;
    }
    once(t: string, f: (e?: unknown) => void) {
      return this.on(t, f);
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
      state.alive--;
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
    fitBounds(b: unknown) {
      state.fits.push(b);
      return this;
    }
    jumpTo(o: unknown) {
      state.jumps.push(o);
      return this;
    }
    resolvers: unknown[] = [];
    setMissingStyleImageResolver(r: unknown) {
      this.resolvers.push(r);
      return this;
    }
    setStyle(url: string) {
      state.styles.push(url);
      return this;
    }
  }
  class FakeMarker {
    rec: { el: HTMLElement; lngLat: [number, number] | null; removed: boolean };
    constructor(o: { element: HTMLElement }) {
      // As MapLibre does: its own classes position the element on the map (position: absolute).
      o.element.classList.add("maplibregl-marker", "maplibregl-marker-anchor-center");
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

import { LIVE_REFRESH_EVENT } from "./events";
import { collapseAttribution, LiveMap } from "./live-map";

const marker = (n: number, o: Partial<MapMarker> = {}): MapMarker => ({
  truckId: `T${n}`,
  unit: `10${n}`,
  plate: null,
  lat: 40 + n,
  lng: -90 - n,
  headingDeg: 0,
  speedMph: 60,
  tone: "ok",
  layer: "loads",
  loadId: `L${n}`,
  label: `10${n} · 60 mph`,
  stale: false,
  state: "moving",
  hover: `10${n}`,
  ...o,
});
const five = [marker(1), marker(2, { tone: "warn" }), marker(3, { tone: "bad" }), marker(4), marker(5)];
const hrefFor = Object.fromEntries(five.map((m) => [m.loadId!, `/live?id=${m.loadId}`]));
const props = { markers: five, route: null, layer: "loads" as const, selectedLoadId: null, hrefFor };

let online = true;
beforeEach(() => {
  lib.state.throwOnCreate = false;
  lib.state.attempts = 0;
  lib.state.created = 0;
  lib.state.removed = 0;
  lib.state.alive = 0;
  lib.state.maxAlive = 0;
  lib.state.styles.length = 0;
  document.documentElement.removeAttribute("data-theme");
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

  it("keeps MapLibre's own marker classes when it restyles a marker (else markers lose their position on the map)", async () => {
    const { rerender } = render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.markers).toHaveLength(5));
    rerender(<LiveMap {...props} selectedLoadId="L2" markers={five.map((m) => ({ ...m, tone: "bad" as const, stale: true }))} />);
    await waitFor(() => expect(lib.state.markers[1].el).toHaveAttribute("aria-pressed", "true"));
    for (const m of lib.state.markers) {
      expect(m.el).toHaveClass("maplibregl-marker", "maplibregl-marker-anchor-center", "bg-d-bad");
      expect(m.el).not.toHaveClass("bg-d-ok");
      // The chosen one is raised and not dimmed (QA ops); the others stay dimmed while stale.
      if (m.el.getAttribute("aria-pressed") === "true") expect(m.el).toHaveClass("z-20", "ring-selbar");
      else expect(m.el).toHaveClass("opacity-60");
    }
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
    // Fix wave C-4: a free truck is a chosen-able marker with its unit number; it opens its truck, never a load.
    expect(freeTruck).not.toHaveAttribute("aria-disabled");
    expect(freeTruck).toHaveTextContent("108");
    act(() => freeTruck.click());
    expect(push).not.toHaveBeenCalled();
    rerender(<LiveMap {...props} markers={markers} layer="free" truckHrefFor={{ T8: "/live?layer=free&truck=T8" }} selectedTruckId="T8" />);
    const [chosen] = screen.getAllByTestId("truck-marker");
    expect(chosen).toHaveAttribute("aria-pressed", "true");
    act(() => chosen.click());
    expect(push).toHaveBeenCalledWith("/live?layer=free&truck=T8", { scroll: false });
  });

  it("centres the map on a chosen free truck (fix wave C-4), once per choice", async () => {
    const markers = [marker(1), marker(8, { layer: "free", loadId: null, tone: "idle", lat: 35, lng: -97 })];
    const { rerender } = render(<LiveMap {...props} markers={markers} layer="free" />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    await waitFor(() => expect(lib.state.markers).toHaveLength(1));
    expect(lib.state.markers[0].el).toHaveTextContent("108");
    lib.state.jumps.length = 0;
    rerender(<LiveMap {...props} markers={markers} layer="free" selectedTruckId="T8" />);
    await waitFor(() => expect(lib.state.jumps).toEqual([{ center: [-97, 35] }]));
    expect(lib.state.markers[0].el).toHaveAttribute("aria-pressed", "true");
    rerender(<LiveMap {...props} markers={[...markers]} layer="free" selectedTruckId="T8" />);
    expect(lib.state.jumps).toHaveLength(1);
  });

  it("fits to the layer's trucks once per layer: a layer change fits again, a refresh never (fix wave 1115, item 8)", async () => {
    const markers = [marker(1), marker(2), marker(8, { layer: "free", loadId: null, tone: "idle", lat: 32, lng: -106 })];
    lib.state.fits.length = 0;
    lib.state.jumps.length = 0;
    const { rerender } = render(<LiveMap {...props} markers={markers} />);
    await waitFor(() => expect(lib.state.fits).toHaveLength(1));
    // The minute refresh: same layer, moved trucks; the view stays the user's.
    rerender(<LiveMap {...props} markers={markers.map((m) => ({ ...m, lat: m.lat + 0.1 }))} />);
    await waitFor(() => expect(lib.state.markers[0].lngLat?.[1]).toBeCloseTo(markers[0].lat + 0.1));
    expect(lib.state.fits).toHaveLength(1);
    expect(lib.state.jumps).toHaveLength(0);
    // The Free trucks layer: its one truck, far away, is brought into view.
    rerender(<LiveMap {...props} markers={markers} layer="free" />);
    await waitFor(() => expect(lib.state.jumps).toEqual([{ center: [-106, 32], zoom: 7 }]));
    rerender(<LiveMap {...props} markers={[...markers]} layer="free" />);
    expect(lib.state.jumps).toHaveLength(1);
  });

  it("removes the map on unmount (Strict Mode's second mount makes exactly one more)", async () => {
    const { unmount } = render(<LiveMap {...props} />, { reactStrictMode: true });
    await waitFor(() => expect(lib.state.created).toBe(1));
    unmount();
    expect(lib.state.removed).toBe(1);
  });
});

// ── Fix round 1: the fallback is neither hair-triggered nor sticky ──
describe("LiveMap fallback rules", () => {
  const T0 = new Date("2026-11-16T15:00:00Z").getTime();
  const at = (ms: number) => vi.setSystemTime(T0 + ms);
  const last = () => lib.state.maps[lib.state.maps.length - 1];
  const tileError = () => act(() => last().fire("error", { error: new Error("tile 503") }));
  const tick = () => act(() => void window.dispatchEvent(new Event(LIVE_REFRESH_EVENT)));
  const goOnline = () =>
    act(() => {
      online = true;
      window.dispatchEvent(new Event("online"));
    });
  const SCHEMATIC = /Positions are drawn schematically/;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at(0);
  });
  afterEach(() => vi.useRealTimers());

  /** A map that has loaded its style and tiles once. */
  async function loadedMap() {
    const r = render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    act(() => last().fire("load"));
    return r;
  }

  it("a single tile error after load does not switch to the schematic", async () => {
    await loadedMap();
    at(60_000);
    tileError();
    expect(screen.queryByText(SCHEMATIC)).toBeNull();
    expect(screen.getByTestId("live-map")).toBeInTheDocument();
    expect(lib.state.removed).toBe(0);
  });

  it("three errors within 30 seconds do; three spread wider do not", async () => {
    await loadedMap();
    at(0);
    tileError();
    at(20_000);
    tileError();
    at(31_000); // the first one is out of the window now
    tileError();
    expect(screen.queryByText(SCHEMATIC)).toBeNull();
    at(40_000);
    tileError();
    expect(await screen.findByText(SCHEMATIC)).toBeInTheDocument();
    expect(screen.getByText("The map will be retried in a few minutes.")).toBeInTheDocument();
    expect(lib.state.removed).toBe(1);
    expect(lib.state.alive).toBe(0);
  });

  it("online restores the map after a tiles failure, never two instances at once", async () => {
    render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    act(() => last().fire("error", { error: new Error("style 404") })); // before load: at once
    expect(await screen.findByText(SCHEMATIC)).toBeInTheDocument();
    goOnline();
    await waitFor(() => expect(lib.state.created).toBe(2));
    expect(screen.queryByText(SCHEMATIC)).toBeNull();
    expect(lib.state.maxAlive).toBe(1);
    expect(lib.state.alive).toBe(1);
  });

  it("offline during a tiles failure says offline; online then retries the map", async () => {
    render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    act(() => last().fire("error", { error: new Error("style 503") }));
    await screen.findByText("The map will be retried in a few minutes.");
    act(() => {
      online = false;
      window.dispatchEvent(new Event("offline"));
    });
    expect(await screen.findByText("You are offline. Positions are drawn schematically.")).toBeInTheDocument();
    goOnline();
    await waitFor(() => expect(lib.state.created).toBe(2));
    expect(lib.state.maxAlive).toBe(1);
  });

  it("offline → schematic saying it waits for the network; back online → the map", async () => {
    await loadedMap();
    act(() => {
      online = false;
      window.dispatchEvent(new Event("offline"));
    });
    expect(await screen.findByText("You are offline. Positions are drawn schematically.")).toBeInTheDocument();
    expect(screen.getByText("The map will be retried when you are back online.")).toBeInTheDocument();
    expect(lib.state.alive).toBe(0);
    goOnline();
    await waitFor(() => expect(lib.state.created).toBe(2));
    expect(lib.state.maxAlive).toBe(1);
  });

  it("retries a tiles failure on the first refresh tick 5 minutes on; a failed retry restarts the back-off", async () => {
    render(<LiveMap {...props} />);
    await waitFor(() => expect(lib.state.created).toBe(1));
    act(() => last().fire("error", { error: new Error("style 503") }));
    await screen.findByText(SCHEMATIC);
    at(4 * 60_000 + 59_000);
    tick();
    expect(lib.state.created).toBe(1);
    at(5 * 60_000);
    tick();
    await waitFor(() => expect(lib.state.created).toBe(2));
    expect(screen.queryByText(SCHEMATIC)).toBeNull();
    // The retry fails before load: back to the schematic, and not again for 5 minutes.
    act(() => last().fire("error", { error: new Error("style 503") }));
    await screen.findByText(SCHEMATIC);
    at(6 * 60_000);
    tick();
    at(9 * 60_000);
    tick();
    expect(lib.state.created).toBe(2);
    at(10 * 60_000);
    tick();
    await waitFor(() => expect(lib.state.created).toBe(3));
    expect(lib.state.maxAlive).toBe(1);
  });

  it("a WebGL failure is final for the page view: no retry on online or on a tick", async () => {
    lib.state.throwOnCreate = true;
    render(<LiveMap {...props} />);
    expect(await screen.findByText("Map tiles are unavailable. Positions are drawn schematically.")).toBeInTheDocument();
    expect(screen.queryByText(/will be retried/)).toBeNull();
    goOnline();
    at(60 * 60_000);
    tick();
    await act(async () => {});
    expect(lib.state.attempts).toBe(1);
  });

  it("theme: the map compares against its own style, also after one made while offline", async () => {
    await loadedMap();
    expect(last().style).toMatch(/positron$/);
    act(() => {
      online = false;
      window.dispatchEvent(new Event("offline"));
    });
    await screen.findByText(/You are offline/);
    act(() => document.documentElement.setAttribute("data-theme", "dark"));
    await act(async () => {});
    goOnline();
    await waitFor(() => expect(lib.state.created).toBe(2));
    expect(last().style).toMatch(/dark$/);
    act(() => document.documentElement.setAttribute("data-theme", "light"));
    await waitFor(() => expect(lib.state.styles).toEqual(["https://tiles.openfreemap.org/styles/positron"]));
  });
  it("resolves a missing style image to an empty one through the map's resolver, set once, in either theme (R-6, fix round 2)", async () => {
    await loadedMap();
    const map = last() as unknown as { handlers: Record<string, unknown[]>; resolvers: unknown[]; hasImage?: unknown; addImage?: unknown };
    const added: [string, { width: number; height: number }][] = [];
    map.hasImage = (id: string) => added.some(([k]) => k === id);
    map.addImage = (id: string, img: { width: number; height: number }) => added.push([id, img]);
    // One resolver per map, no event listener (a listener cannot supply the image for the request that missed it).
    expect(map.resolvers).toHaveLength(1);
    expect(map.handlers.styleimagemissing).toBeUndefined();
    const resolve = map.resolvers[0] as (id: string) => void | Promise<void>;
    await resolve("circle-11");
    expect(added).toEqual([["circle-11", expect.objectContaining({ width: 1, height: 1 })]]);
    // A theme swap is a new style on the same map: the resolver is the map's, not set again, and still answers.
    act(() => document.documentElement.setAttribute("data-theme", "dark"));
    await waitFor(() => expect(lib.state.styles).toEqual(["https://tiles.openfreemap.org/styles/dark"]));
    expect(map.resolvers).toHaveLength(1);
    await resolve("circle-11");
    expect(added).toHaveLength(1);
  });
  it("a style that fails to load after a theme change falls back like an early error; the retry uses the current theme (polish A, item 11)", async () => {
    await loadedMap();
    act(() => document.documentElement.setAttribute("data-theme", "dark"));
    await waitFor(() => expect(lib.state.styles).toEqual(["https://tiles.openfreemap.org/styles/dark"]));
    // MapLibre reports the failed style fetch as one error event; style.load never comes.
    act(() => last().fire("error", { error: new Error("style fetch failed") }));
    expect(await screen.findByText(SCHEMATIC)).toBeInTheDocument();
    expect(screen.getByText("The map will be retried in a few minutes.")).toBeInTheDocument();
    expect(lib.state.alive).toBe(0);
    // The same retry rules: online at once (or the tick 5 minutes on), with one instance, in the theme of that moment.
    goOnline();
    await waitFor(() => expect(lib.state.created).toBe(2));
    expect(last().style).toMatch(/dark$/);
    expect(lib.state.maxAlive).toBe(1);
  });

  it("after the swapped style loads, a single tile error is noise again", async () => {
    await loadedMap();
    act(() => document.documentElement.setAttribute("data-theme", "dark"));
    await waitFor(() => expect(lib.state.styles).toHaveLength(1));
    act(() => last().fire("style.load"));
    at(60_000);
    tileError();
    expect(screen.queryByText(SCHEMATIC)).toBeNull();
    expect(lib.state.removed).toBe(0);
  });
});

describe("collapseAttribution (OPS-5)", () => {
  const build = (width: number) => {
    const el = document.createElement("div");
    Object.defineProperty(el, "offsetWidth", { value: width });
    el.innerHTML = '<details class="maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show" open></details>';
    return { el, attrib: el.firstElementChild as HTMLElement };
  };
  it("a narrow map starts with the attribution's button only", () => {
    const { el, attrib } = build(212);
    collapseAttribution(el);
    expect(attrib).not.toHaveClass("maplibregl-compact-show");
    expect(attrib).toHaveClass("maplibregl-compact");
  });
  it("a wide map keeps it open", () => {
    const { el, attrib } = build(1000);
    collapseAttribution(el);
    expect(attrib).toHaveClass("maplibregl-compact-show");
  });
});
