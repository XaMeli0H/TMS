import { chargesTotalCents, linehaulCents, loadRatePerMile, loadRpm, rateBasisCents } from "./money";

const ch = [
  { kind: "linehaul", amount_cents: 650000 },
  { kind: "fuel_surcharge", amount_cents: 41250 },
  { kind: "detention", amount_cents: 0 },
] as const;

describe("load money (integer cents)", () => {
  it("contract values", () => {
    expect(chargesTotalCents(ch)).toBe(691250);
    expect(linehaulCents(ch)).toBe(650000);
    expect(loadRatePerMile({ rate_cents: 650000, loaded_mi: 2402 })).toBe("$2.71/mi");
    expect(loadRatePerMile({ rate_cents: 650000, loaded_mi: null })).toBeNull();
    const withDetention = [
      { kind: "linehaul", amount_cents: 650000 },
      { kind: "detention", amount_cents: 25000 },
      { kind: "lumper", amount_cents: 18000 },
    ] as const;
    expect(rateBasisCents(withDetention)).toBe(675000); // lumper is paid back, not earned
    expect(rateBasisCents([{ kind: "linehaul", amount_cents: 200000 }, { kind: "detention", amount_cents: 10000 }, { kind: "lumper", amount_cents: 5000 }])).toBe(210000);
  });

  it("rate per mile is the rate basis ÷ loaded miles", () => {
    expect(loadRatePerMile({ rate_cents: 691250, loaded_mi: 2402 })).toBe("$2.88/mi");
  });

  it("zero, negative or non-finite loaded miles give no rate", () => {
    expect(loadRatePerMile({ rate_cents: 650000, loaded_mi: 0 })).toBeNull();
    expect(loadRatePerMile({ rate_cents: 650000, loaded_mi: -5 })).toBeNull();
    expect(loadRatePerMile({ rate_cents: 650000, loaded_mi: Number.NaN })).toBeNull();
  });

  it("empty lists are zero", () => {
    expect(chargesTotalCents([])).toBe(0);
    expect(linehaulCents([])).toBe(0);
    expect(rateBasisCents([])).toBe(0);
  });

  it("sums up to Number.MAX_SAFE_INTEGER exactly; past it, or with a non-integer, a RangeError instead of a wrong total", () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(chargesTotalCents([{ amount_cents: max - 1 }, { amount_cents: 1 }])).toBe(max);
    expect(() => chargesTotalCents([{ amount_cents: max }, { amount_cents: 1 }])).toThrow(RangeError);
    expect(() => chargesTotalCents([{ amount_cents: 1.5 }])).toThrow(RangeError);
    expect(() => chargesTotalCents([{ amount_cents: -1 }])).toThrow(RangeError);
    expect(() => linehaulCents([{ kind: "linehaul", amount_cents: max }, { kind: "linehaul", amount_cents: max }])).toThrow(RangeError);
    expect(() => rateBasisCents([{ kind: "linehaul", amount_cents: max }, { kind: "fuel_surcharge", amount_cents: 1 }])).toThrow(RangeError);
    expect(rateBasisCents([{ kind: "linehaul", amount_cents: max - 1 }, { kind: "fuel_surcharge", amount_cents: 1 }])).toBe(max);
  });

  it("the rate refuses a basis that is not a safe sum", () => {
    expect(() => loadRatePerMile({ rate_cents: Number.MAX_SAFE_INTEGER + 1, loaded_mi: 10 })).toThrow(RangeError);
  });
});

describe("loadRpm", () => {
  it("uses actual loaded miles and planned empty miles (spec example)", () => {
    expect(loadRpm({ rate_cents: 300000, loaded_mi: 1250, empty_mi: 85, actual_loaded_mi: 1262, actual_empty_mi: null })).toEqual({
      loaded: "$2.38/mi",
      loadedActual: true,
      allMile: "$2.23/mi",
      allMileActual: false,
      totalMi: 1347,
      totalActual: false,
    });
  });

  it("every flag is true when everything is actual", () => {
    const r = loadRpm({ rate_cents: 300000, loaded_mi: 1250, empty_mi: 85, actual_loaded_mi: 1262, actual_empty_mi: 90 });
    expect(r).toEqual({ loaded: "$2.38/mi", loadedActual: true, allMile: "$2.22/mi", allMileActual: true, totalMi: 1352, totalActual: true });
  });

  it("a missing empty counts as 0 only when both empties are null", () => {
    const r = loadRpm({ rate_cents: 300000, loaded_mi: 1250, empty_mi: null, actual_loaded_mi: null, actual_empty_mi: null });
    expect(r).toEqual({ loaded: "$2.40/mi", loadedActual: false, allMile: "$2.40/mi", allMileActual: false, totalMi: 1250, totalActual: false });
  });

  it("no miles gives nulls", () => {
    expect(loadRpm({ rate_cents: 300000, loaded_mi: null, empty_mi: null, actual_loaded_mi: null, actual_empty_mi: null })).toEqual({
      loaded: null,
      loadedActual: false,
      allMile: null,
      allMileActual: false,
      totalMi: null,
      totalActual: false,
    });
  });
});
