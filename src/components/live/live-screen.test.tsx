// The live screen hands the room's zones to the map and each truck's zone to both truck lists.
import { isValidElement, type ReactNode } from "react";
import type { LiveModel } from "@/lib/dispatch/live-model";
import type { MapZone } from "@/lib/zones/model";
import { TruckList } from "./free-truck-list";
import { LiveMapSwitch } from "./live-map-switch";
import { LiveScreen } from "./live-screen";

vi.mock("maplibre-gl", () => ({}));
vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/live", useSearchParams: () => new URLSearchParams() }));

/** The first element of `type` anywhere in a rendered tree's props. */
function find(node: ReactNode, type: unknown): React.ReactElement | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, type);
      if (f) return f;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === type) return node;
  const p = node.props as Record<string, unknown>;
  for (const k of Object.keys(p)) {
    const f = find(p[k] as ReactNode, type);
    if (f) return f;
  }
  return null;
}

const zone: MapZone = { id: "Z1", name: "Yard #1", kind: "yard", lat: 41.5, lng: -88, radiusM: 300 };
const model = { markers: [], freeTrucks: [], allTrucks: [], groups: [], dataAt: null } as unknown as LiveModel;
const screen = (layer: "free" | "all") =>
  LiveScreen({ model, zones: [zone], truckZones: { T1: zone }, hrefFor: {}, truckHrefFor: {}, selectedId: null, selectedTruckId: null, layer, route: null, trip: null, tz: "America/Chicago", searchParams: {}, card: null });

describe("LiveScreen zones", () => {
  it("passes the zones to the map", () => {
    expect((find(screen("free"), LiveMapSwitch)!.props as { zones?: MapZone[] }).zones).toEqual([zone]);
  });
  it.each(["free", "all"] as const)("passes each truck's zone to the %s truck list", (layer) => {
    expect((find(screen(layer), TruckList)!.props as { zoneOf?: Record<string, MapZone> }).zoneOf).toEqual({ T1: zone });
  });
});
