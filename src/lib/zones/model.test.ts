import { compareZones, distanceM, isZoneKind, METERS_PER_MILE, toMapZone, zoneAt, zoneKindText, zoneLine, zoneNorth, zoneRing, type MapZone } from "./model";

const z = (o: Partial<MapZone> & { id: string }): MapZone => ({ name: "Z", kind: "yard", lat: 41.5, lng: -90.5, radiusM: 150, ...o });

describe("distanceM", () => {
  it("one degree of latitude is about 111,196 m (R = 3958.8 mi)", () => {
    expect(Math.abs(distanceM({ lat: 41, lng: -90 }, { lat: 42, lng: -90 }) - 111196.2)).toBeLessThanOrEqual(1);
    expect(METERS_PER_MILE).toBe(1609.344);
  });
});

describe("zoneAt", () => {
  const yard = z({ id: "a", radiusM: 150 });
  it("counts the edge as inside, not a metre beyond", () => {
    // 0.5 m tolerance absorbs the 6-decimal rounding of the north point.
    expect(zoneAt(zoneNorth(yard), [yard])).toBe(yard);
    expect(zoneAt(zoneNorth({ ...yard, radiusM: 151.5 }), [yard])).toBeNull();
  });
  it("zoneNorth is due north of the centre", () => {
    const n = zoneNorth(yard);
    expect(n.lng).toBe(yard.lng);
    expect(n.lat).toBeGreaterThan(yard.lat);
  });
  it("returns null without a point or zones", () => {
    expect(zoneAt(null, [yard])).toBeNull();
    expect(zoneAt({ lat: 41.5, lng: -90.5 }, [])).toBeNull();
  });
  it("restricted wins over a smaller yard", () => {
    const small = z({ id: "s", radiusM: 50 });
    const restricted = z({ id: "r", kind: "restricted", radiusM: 500 });
    expect(zoneAt({ lat: 41.5, lng: -90.5 }, [small, restricted])).toBe(restricted);
  });
  it("a zone that misses the point never wins", () => {
    const far = z({ id: "f", kind: "restricted", lat: 30, lng: -80 });
    expect(zoneAt({ lat: 41.5, lng: -90.5 }, [far, yard])).toBe(yard);
  });
  it("smaller radius wins, then name, then id", () => {
    const p = { lat: 41.5, lng: -90.5 };
    const big = z({ id: "b", radiusM: 300 });
    const small = z({ id: "s", radiusM: 100, name: "Zed" });
    expect(zoneAt(p, [big, small])).toBe(small);
    const a = z({ id: "2", name: "Alpha" });
    const b = z({ id: "1", name: "Beta" });
    expect(zoneAt(p, [b, a])).toBe(a);
    const c = z({ id: "1", name: "Alpha" });
    expect(zoneAt(p, [a, c])).toBe(c);
  });
});

describe("compareZones", () => {
  it("is the zoneAt order: restricted first, then the smaller radius, then name, then id", () => {
    const list = [z({ id: "2", name: "Beta", radiusM: 300 }), z({ id: "1", name: "Beta", radiusM: 300 }), z({ id: "3", name: "Alpha", radiusM: 300 }), z({ id: "4", name: "Zed", radiusM: 100 }), z({ id: "5", kind: "restricted", radiusM: 900 })];
    expect([...list].sort(compareZones).map((x) => x.id)).toEqual(["5", "4", "3", "1", "2"]);
    // zoneAt picks the first of the zones that hold the point in this order.
    expect(zoneAt({ lat: 41.5, lng: -90.5 }, list)?.id).toBe("5");
  });
});

describe("zoneRing", () => {
  it("is a closed ring of 65 points at the radius", () => {
    const zone = { lat: 41.5, lng: -90.5, radiusM: 400 };
    const ring = zoneRing(zone);
    expect(ring).toHaveLength(65);
    expect(ring[0]).toEqual(ring[64]);
    for (const [lng, lat] of ring) expect(Math.abs(distanceM(zone, { lat, lng }) - 400)).toBeLessThan(2);
    // Quarter turns: north, east, south, west.
    expect(ring[0][0]).toBe(zone.lng);
    expect(ring[0][1]).toBeGreaterThan(zone.lat);
    expect(ring[16][0]).toBeGreaterThan(zone.lng);
    expect(Math.abs(ring[16][1] - zone.lat)).toBeLessThan(1e-4);
    expect(Math.abs(ring[32][0] - zone.lng)).toBeLessThan(1e-6);
    expect(ring[32][1]).toBeLessThan(zone.lat);
    expect(ring[48][0]).toBeLessThan(zone.lng);
  });
  it("needs at least 3 steps", () => {
    expect(() => zoneRing({ lat: 41.5, lng: -90.5, radiusM: 100 }, 2)).toThrow(RangeError);
    expect(zoneRing({ lat: 41.5, lng: -90.5, radiusM: 100 }, 3)).toHaveLength(4);
  });
});

describe("text", () => {
  it("zoneLine", () => {
    expect(zoneLine({ name: "Yard #1", kind: "yard" })).toBe("In Yard #1");
    expect(zoneLine({ name: "Low bridge", kind: "restricted" })).toBe("In restricted zone: Low bridge");
  });
  it("zoneKindText and isZoneKind", () => {
    expect([zoneKindText("yard"), zoneKindText("shop"), zoneKindText("restricted"), zoneKindText(null), zoneKindText("x")]).toEqual(["Yard", "Shop", "Restricted", "None", "x"]);
    expect(isZoneKind("shop")).toBe(true);
    expect(isZoneKind("x")).toBe(false);
  });
});

describe("toMapZone", () => {
  const row = { id: "p", name: "Yard", zone_kind: "yard", lat: "41.5", lng: "-90.5", geofence_radius_m: "200" } as never;
  it("converts numeric strings", () => {
    expect(toMapZone(row)).toEqual({ id: "p", name: "Yard", kind: "yard", lat: 41.5, lng: -90.5, radiusM: 200 });
  });
  it("is null without a kind or coordinates", () => {
    expect(toMapZone({ ...(row as object), zone_kind: null } as never)).toBeNull();
    expect(toMapZone({ ...(row as object), lat: null } as never)).toBeNull();
  });
});
