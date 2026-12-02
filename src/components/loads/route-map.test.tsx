// The route map's pure part (routeFeatures) and its empty state.
import { render, screen } from "@testing-library/react";
import type { PlannedLeg, RouteStop } from "@/lib/loads/route";
import { RouteMap, routeFeatures } from "./route-map";

vi.mock("@/components/live/mapkit-loader", () => ({ loadMapKit: () => new Promise(() => {}), onMapKitFailure: () => () => {} }));

const CHI = { lat: 41.8781, lng: -87.6298 };
const STL = { lat: 38.627, lng: -90.1994 };
const DAL = { lat: 32.7767, lng: -96.797 };

const stop = (sequence: number, stop_type: RouteStop["stop_type"], p: { lat: number; lng: number } | null, name: string): RouteStop => ({
  sequence,
  stop_type,
  lat: p?.lat ?? null,
  lng: p?.lng ?? null,
  name,
});

const STOPS = [stop(1, "pickup", CHI, "Acme Chicago"), stop(2, "delivery", DAL, "Dock Dallas")];
const road: PlannedLeg = { from: CHI, to: DAL, miles: 967.4, line: [[CHI.lat, CHI.lng], [STL.lat, STL.lng], [DAL.lat, DAL.lng]], road: true, empty: false };
const straight: PlannedLeg = { from: CHI, to: DAL, miles: 800, line: null, road: false, empty: false };
const empty: PlannedLeg = { from: STL, to: CHI, miles: 260, line: [[STL.lat, STL.lng], [CHI.lat, CHI.lng]], road: true, empty: true };

describe("routeFeatures", () => {
  it("numbers the markers with P or D, in sequence", () => {
    const f = routeFeatures([STOPS[1], STOPS[0]], [road]);
    expect(f.markers.map((m) => m.label)).toEqual(["1 P", "2 D"]);
    expect(f.markers[0]).toMatchObject({ lat: CHI.lat, lng: CHI.lng, name: "Acme Chicago" });
  });

  it("a road leg is solid along its line, a straight estimate is dashed between its ends", () => {
    expect(routeFeatures(STOPS, [road]).lines).toEqual([{ points: road.line, dashed: false, light: false }]);
    expect(routeFeatures(STOPS, [straight]).lines).toEqual([{ points: [[CHI.lat, CHI.lng], [DAL.lat, DAL.lng]], dashed: true, light: false }]);
  });

  it("the empty leg is dashed and light", () => {
    expect(routeFeatures(STOPS, [empty, road]).lines[0]).toMatchObject({ dashed: true, light: true });
  });

  it("a stop without coordinates has no marker; fewer than two points is not enough", () => {
    const f = routeFeatures([STOPS[0], stop(2, "delivery", null, "Unknown")], []);
    expect(f.markers.map((m) => m.label)).toEqual(["1 P"]);
    expect(f.enough).toBe(false);
    expect(routeFeatures(STOPS, [road]).enough).toBe(true);
  });
});

describe("RouteMap", () => {
  it("says so when there are not enough stops with coordinates", () => {
    render(<RouteMap stops={[STOPS[0]]} legs={[]} appleMaps={false} />);
    expect(screen.getByText("Not enough stops with coordinates to draw a route")).toBeInTheDocument();
  });

  it("without Apple Maps draws the schematic with the numbered stops", () => {
    render(<RouteMap stops={STOPS} legs={[road]} appleMaps={false} />);
    expect(screen.getByRole("button", { name: "1 P: Acme Chicago" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2 D: Dock Dallas" })).toBeInTheDocument();
  });
});
