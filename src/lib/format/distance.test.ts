import { formatMiles, formatRatePerMile } from "./distance";

describe("formatMiles", () => {
  it("contract value", () => {
    expect(formatMiles(1804.4)).toBe("1,804");
  });

  it("rounds half up and handles zero", () => {
    expect(formatMiles(1804.5)).toBe("1,805");
    expect(formatMiles(0)).toBe("0");
  });
});

describe("formatRatePerMile", () => {
  it("contract values", () => {
    expect(formatRatePerMile(650000, 2402)).toBe("$2.71/mi");
    expect(formatRatePerMile(650000, 0)).toBeNull();
  });

  it("no rate for negative or non-finite miles", () => {
    expect(formatRatePerMile(650000, -1)).toBeNull();
    expect(formatRatePerMile(650000, Number.NaN)).toBeNull();
  });
});
