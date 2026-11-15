import { chargesTotalCents, linehaulCents, loadRatePerMile, rateBasisCents } from "./money";

const ch = [
  { kind: "linehaul", amount_cents: 650000 },
  { kind: "fuel_surcharge", amount_cents: 41250 },
  { kind: "detention", amount_cents: 0 },
] as const;

describe("load money (integer cents)", () => {
  it("contract values", () => {
    expect(chargesTotalCents(ch)).toBe(691250);
    expect(linehaulCents(ch)).toBe(650000);
    expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: 2402 })).toBe("$2.71/mi");
    expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: null })).toBeNull();
    const withDetention = [
      { kind: "linehaul", amount_cents: 650000 },
      { kind: "detention", amount_cents: 25000 },
      { kind: "lumper", amount_cents: 18000 },
    ] as const;
    expect(rateBasisCents(withDetention)).toBe(650000);
    expect(rateBasisCents(ch)).toBe(691250); // detention and lumper do not inflate the rate
  });

  it("rate per mile is (linehaul + fuel surcharge) ÷ loaded miles (phase-2 notes)", () => {
    expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 41250, loaded_mi: 2402 })).toBe("$2.88/mi");
  });

  it("zero, negative or non-finite loaded miles give no rate", () => {
    expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: 0 })).toBeNull();
    expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: -5 })).toBeNull();
    expect(loadRatePerMile({ linehaul_cents: 650000, fuel_surcharge_cents: 0, loaded_mi: Number.NaN })).toBeNull();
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
    expect(() => loadRatePerMile({ linehaul_cents: Number.MAX_SAFE_INTEGER, fuel_surcharge_cents: 1, loaded_mi: 10 })).toThrow(RangeError);
  });
});
