import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import type { MapMarker } from "@/lib/dispatch/live-model";
import { MapFallback } from "./map-fallback";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const m = (n: number, o: Partial<MapMarker> = {}): MapMarker => ({
  truckId: `T${n}`,
  unit: `10${n}`,
  plate: null,
  lat: 40,
  lng: -90 - n,
  headingDeg: null,
  speedMph: null,
  tone: "warn",
  layer: "loads",
  loadId: `L${n}`,
  label: `10${n} · 42 min old`,
  stale: true,
  state: "offline",
  hover: `10${n}`,
  ...o,
});

describe("MapFallback", () => {
  it("draws the selected route and names each marker, stale ones with their age", () => {
    const route = { travelled: [[-82.9, 39.9], [-104, 41]] as [number, number][], remaining: [[-104, 41], [-122.7, 45.5]] as [number, number][], destination: [-122.7, 45.5] as [number, number] };
    render(<MapFallback markers={[m(1), m(2, { stale: false, label: "102 · 61 mph" })]} route={route} layer="loads" selectedLoadId="L1" hrefFor={{ L1: "/live?id=L1", L2: "/live?id=L2" }} reason="tiles" />);
    expect(screen.getByTestId("route-travelled")).toBeInTheDocument();
    expect(screen.getByTestId("route-remaining")).toHaveAttribute("stroke-dasharray", "3 6");
    const [a, b] = screen.getAllByTestId("truck-marker");
    expect(a).toHaveAttribute("title", "101 · 42 min old");
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(b).toHaveAttribute("aria-pressed", "false");
    expect(a.dataset.layer).toBe("loads");
  });

  it("without markers or a route it still says why there is no map", () => {
    render(<MapFallback markers={[]} route={null} layer="loads" selectedLoadId={null} hrefFor={{}} reason="webgl" />);
    expect(screen.getByText("Map tiles are unavailable. Positions are drawn schematically.")).toBeInTheDocument();
    expect(screen.queryAllByTestId("truck-marker")).toHaveLength(0);
    expect(screen.queryByTestId("route-travelled")).toBeNull();
  });
});
