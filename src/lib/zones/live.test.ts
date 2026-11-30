import type { MapMarker } from "@/lib/dispatch/live-model";
import { markersWithZones, truckZones } from "./live";
import type { MapZone } from "./model";

const yard: MapZone = { id: "y", name: "Yard #1", kind: "yard", lat: 41.5, lng: -90.5, radiusM: 200 };
const marker = (truckId: string) => ({ truckId, label: "P1041TM · unit 1041", hover: "P1041TM · unit 1041 · Marcus Hill" }) as MapMarker;

describe("truckZones", () => {
  it("lists only trucks inside a zone", () => {
    const r = truckZones([{ truckId: "in", lat: 41.5, lng: -90.5 }, { truckId: "out", lat: 40, lng: -90.5 }, { truckId: "none", lat: null, lng: null }], [yard]);
    expect(r).toEqual({ in: yard });
  });
});

describe("markersWithZones", () => {
  it("appends the zone line to label and hover, leaves others as they were", () => {
    const a = marker("in");
    const b = marker("out");
    const [x, y] = markersWithZones([a, b], { in: yard });
    expect(x.label).toBe("P1041TM · unit 1041 · In Yard #1");
    expect(x.hover).toBe("P1041TM · unit 1041 · Marcus Hill · In Yard #1");
    expect(y).toBe(b);
    expect(a.label).toBe("P1041TM · unit 1041");
    expect(a.hover).toBe("P1041TM · unit 1041 · Marcus Hill");
  });
});
