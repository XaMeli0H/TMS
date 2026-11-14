import { EARTH_RADIUS_MI, ROAD_FACTOR, greatCircleMiles, straightLineDistance, type LatLng } from "./distance";

// Reference figures: haversine on a sphere of 3958.8 mi, cross-checked with the
// spherical law of cosines (they agree to 1e-9 mi).
const CHI = { lat: 41.8781, lng: -87.6298 };
const IND = { lat: 39.7684, lng: -86.1581 };
const GRV = { lat: 39.8784, lng: -82.8838 };
const PDX = { lat: 45.5152, lng: -122.6784 };
const NYC = { lat: 40.7128, lng: -74.006 };
const LAX = { lat: 34.0522, lng: -118.2437 };
const DAL = { lat: 32.7767, lng: -96.797 };

describe("greatCircleMiles", () => {
  it("uses the constants of spec 5.8", () => {
    expect(ROAD_FACTOR).toBe(1.2);
    expect(EARTH_RADIUS_MI).toBe(3958.8);
  });
  it("matches known city pairs to within a mile", () => {
    expect(Math.abs(greatCircleMiles(NYC, LAX) - 2445.59)).toBeLessThan(1);
    expect(Math.abs(greatCircleMiles(CHI, DAL) - 804.66)).toBeLessThan(1);
    expect(Math.abs(greatCircleMiles(CHI, IND) - 164.82)).toBeLessThan(1);
    expect(greatCircleMiles(GRV, PDX)).toBeCloseTo(2036.36, 1);
  });
  it("refuses coordinates that are not on the globe", () => {
    expect(() => greatCircleMiles({ lat: Number.NaN, lng: 0 }, CHI)).toThrow(RangeError);
    expect(() => greatCircleMiles({ lat: 91, lng: 0 }, CHI)).toThrow(RangeError);
    expect(() => greatCircleMiles(CHI, { lat: 0, lng: -181 })).toThrow(RangeError);
  });
  it("handles antipodes and the antimeridian without NaN", () => {
    expect(greatCircleMiles({ lat: 0, lng: 0 }, { lat: 0, lng: 180 })).toBeCloseTo(Math.PI * EARTH_RADIUS_MI, 6);
    expect(greatCircleMiles({ lat: 0, lng: 179.5 }, { lat: 0, lng: -179.5 })).toBeCloseTo((Math.PI / 180) * EARTH_RADIUS_MI, 6);
  });
});

describe("straightLineDistance", () => {
  it("is the great circle × 1.2", () => {
    expect(straightLineDistance.miles(GRV, PDX)).toBeCloseTo(2443.63, 2);
    expect(straightLineDistance.miles(CHI, IND)).toBeCloseTo(197.79, 2);
  });
});

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const point = (r: () => number): LatLng => ({ lat: r() * 180 - 90, lng: r() * 360 - 180 });

describe("distance — properties", () => {
  it("symmetric, zero for identical points, finite and never negative", () => {
    const r = rng(7);
    for (let i = 0; i < 1000; i++) {
      const a = point(r);
      const b = point(r);
      const ab = straightLineDistance.miles(a, b);
      expect(Number.isFinite(ab)).toBe(true);
      expect(ab).toBeGreaterThanOrEqual(0);
      expect(ab).toBeLessThanOrEqual(Math.PI * EARTH_RADIUS_MI * ROAD_FACTOR + 1e-6);
      expect(ab).toBeCloseTo(straightLineDistance.miles(b, a), 9);
      expect(straightLineDistance.miles(a, { ...a })).toBe(0);
    }
  });
});
