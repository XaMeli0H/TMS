import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { LiveMapSwitch } from "./live-map-switch";
import { chooseLiveMap } from "./map-choice";
import { loadMapKit } from "./mapkit-loader";

// Stand-ins: the MapLibre map marks itself; MapKit never loads here (no network in tests).
vi.mock("./live-map", () => ({ LiveMap: () => <div data-testid="live-map" data-map="maplibre" /> }));
vi.mock("./mapkit-loader", () => ({
  loadMapKit: vi.fn(() => Promise.reject(new Error("MapKit unavailable"))),
  onMapKitFailure: vi.fn(() => () => {}),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const props = { markers: [], route: null, layer: "loads" as const, selectedLoadId: null, hrefFor: {} };

describe("chooseLiveMap", () => {
  it("draws Apple Maps only when configured and not failed", () => {
    expect(chooseLiveMap(true, false)).toBe("apple");
    expect(chooseLiveMap(true, true)).toBe("maplibre");
    expect(chooseLiveMap(false, false)).toBe("maplibre");
    expect(chooseLiveMap(false, true)).toBe("maplibre");
  });
});

describe("LiveMapSwitch", () => {
  beforeEach(() => {
    vi.mocked(loadMapKit).mockClear();
  });

  it("draws the MapLibre map and never loads MapKit when Apple Maps is not configured", () => {
    render(<LiveMapSwitch appleMaps={false} {...props} />);
    expect(screen.getByTestId("live-map")).toHaveAttribute("data-map", "maplibre");
    expect(loadMapKit).not.toHaveBeenCalled();
    expect(document.querySelector('script[src*="apple-mapkit"]')).toBeNull();
  });

  it("falls back to the MapLibre map when MapKit fails to load or authorise", async () => {
    render(<LiveMapSwitch appleMaps {...props} />);
    expect(loadMapKit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId("live-map")).toHaveAttribute("data-map", "maplibre"));
  });

  it("keeps the Apple map's area while MapKit is loading", () => {
    vi.mocked(loadMapKit).mockImplementationOnce(() => new Promise(() => {}));
    render(<LiveMapSwitch appleMaps {...props} />);
    expect(screen.getByTestId("live-map")).toHaveAttribute("data-map", "apple");
  });
});
