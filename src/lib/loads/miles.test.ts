import { greatCircleMiles } from "@/lib/dispatch/distance";
import { estimateEmptyMiles, estimateLoadedMiles } from "./miles";

const CHI = { lat: 41.8781, lng: -87.6298 },
  JOL = { lat: 41.525, lng: -88.0817 },
  IND = { lat: 39.7684, lng: -86.1581 },
  DAL = { lat: 32.7767, lng: -96.797 },
  GRV = { lat: 39.8784, lng: -82.8838 },
  PDX = { lat: 45.5152, lng: -122.6784 };
const NONE = { lat: null, lng: null };

describe("miles estimate (spec 10а.2, 5.8: great circle × 1.2)", () => {
  it("contract values", () => {
    expect(greatCircleMiles(GRV, PDX)).toBeCloseTo(2036.36, 1); // the dispatch/distance function (re-derived: 2036.356 with R 3958.8)
    expect(estimateLoadedMiles([GRV, PDX])).toEqual({ miles: 2443.6 });
    expect(estimateLoadedMiles([CHI, JOL, IND, DAL])).toEqual({ miles: 1146.2 }); // not 40.5 + 189.3 + 916.3 = 1146.1
    expect(estimateLoadedMiles([CHI, NONE, DAL])).toEqual({ miles: null, missing: [1] });
    expect(estimateEmptyMiles(CHI, DAL)).toBe(965.6);
    expect(estimateEmptyMiles(null, DAL)).toBeNull();
  });

  it("every stop without usable coordinates is listed; nothing throws", () => {
    expect(estimateLoadedMiles([NONE, CHI, { lat: 41.9, lng: null }, { lat: 200, lng: 10 }, DAL])).toEqual({ miles: null, missing: [0, 2, 3] });
    expect(estimateLoadedMiles([{ lat: Number.NaN, lng: 1 }, CHI])).toEqual({ miles: null, missing: [0] });
  });

  it("one stop or none has no estimate (OPS-7: not zero miles); the same place twice is zero", () => {
    expect(estimateLoadedMiles([])).toEqual({ miles: null, missing: [] });
    expect(estimateLoadedMiles([CHI])).toEqual({ miles: null, missing: [] });
    expect(estimateLoadedMiles([CHI, CHI])).toEqual({ miles: 0 });
  });

  it("empty miles: null when either side lacks coordinates, never a RangeError", () => {
    expect(estimateEmptyMiles(CHI, NONE)).toBeNull();
    expect(estimateEmptyMiles(NONE, DAL)).toBeNull();
    expect(estimateEmptyMiles({ lat: 91, lng: 0 }, DAL)).toBeNull();
    expect(estimateEmptyMiles(CHI, CHI)).toBe(0);
  });
});

describe("estimates above the schema's 10,000-mile limit (review P5)", () => {
  it("a loaded estimate over the limit is unknown, not a value the form would refuse", () => {
    const zigzag = Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? { lat: 25.8, lng: -80.2 } : { lat: 47.6, lng: -122.3 }));
    expect(estimateLoadedMiles(zigzag)).toEqual({ miles: null, missing: [] });
  });
  it("empty miles over the limit are unknown", () => {
    expect(estimateEmptyMiles({ lat: 25.8, lng: -80.2 }, { lat: -33.9, lng: 151.2 })).toBeNull();
  });
});
