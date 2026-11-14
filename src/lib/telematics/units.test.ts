import { METERS_PER_MILE, metersToMiles, msToMinutes, normalizeHeading } from "./units";

describe("metersToMiles", () => {
  it("converts metres to miles rounded to 0.1", () => {
    expect(METERS_PER_MILE).toBe(1609.344);
    expect(metersToMiles(1609.344)).toBe(1);
    expect(metersToMiles(482803.2)).toBe(300);
    expect(metersToMiles(160934)).toBe(100);
    expect(metersToMiles(0)).toBe(0);
    expect(metersToMiles(2414.016)).toBe(1.5);
  });

  it("refuses negative, non-finite and non-numeric input", () => {
    expect(metersToMiles(-5)).toBeNull();
    expect(metersToMiles("x")).toBeNull();
    expect(metersToMiles("1609.344")).toBeNull();
    expect(metersToMiles(null)).toBeNull();
    expect(metersToMiles(undefined)).toBeNull();
    expect(metersToMiles(Number.NaN)).toBeNull();
    expect(metersToMiles(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("msToMinutes", () => {
  it("floors to whole minutes", () => {
    expect(msToMinutes(22_200_000)).toBe(370);
    expect(msToMinutes(59_999)).toBe(0);
    expect(msToMinutes(60_000)).toBe(1);
  });

  it("clamps negatives to 0 and refuses non-numbers", () => {
    expect(msToMinutes(-1)).toBe(0);
    expect(msToMinutes(null)).toBeNull();
    expect(msToMinutes("60000")).toBeNull();
    expect(msToMinutes(Number.NaN)).toBeNull();
    expect(msToMinutes(Number.NEGATIVE_INFINITY)).toBeNull();
  });
});

describe("normalizeHeading", () => {
  it("rounds and wraps into 0..359", () => {
    expect(normalizeHeading(-1)).toBe(359);
    expect(normalizeHeading(360)).toBe(0);
    expect(normalizeHeading(151.69)).toBe(152);
    expect(normalizeHeading(359.6)).toBe(0);
    expect(normalizeHeading(725)).toBe(5);
    expect(normalizeHeading(0)).toBe(0);
  });

  it("refuses non-finite and non-numeric input", () => {
    expect(normalizeHeading(null)).toBeNull();
    expect(normalizeHeading("90")).toBeNull();
    expect(normalizeHeading(Number.NaN)).toBeNull();
  });
});
