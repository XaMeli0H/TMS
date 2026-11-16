import { truckName, truckNameLong, truckNameParts } from "./truck-label";

describe("the live map's truck name", () => {
  it("is the plate when the truck has one", () => {
    expect(truckName({ plate: "P1041TM", unit: "1041" })).toBe("P1041TM");
    expect(truckName({ plate: "  P1041TM ", unit: "1041" })).toBe("P1041TM");
  });

  it("falls back to the unit number without a plate (null, missing or blank)", () => {
    expect(truckName({ plate: null, unit: "1041" })).toBe("1041");
    expect(truckName({ plate: undefined, unit: "1041" })).toBe("1041");
    expect(truckName({ plate: "   ", unit: "1041" })).toBe("1041");
  });

  it("shows both where there is room: the plate first, the unit number second", () => {
    expect(truckNameParts({ plate: "P1041TM", unit: "1041" })).toEqual({ primary: "P1041TM", secondary: "1041" });
    expect(truckNameParts({ plate: null, unit: "1041" })).toEqual({ primary: "1041", secondary: null });
    expect(truckNameLong({ plate: "P1041TM", unit: "1041" })).toBe("P1041TM · unit 1041");
    expect(truckNameLong({ plate: "", unit: "1041" })).toBe("1041");
  });
});
