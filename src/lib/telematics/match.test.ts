import { matchTrucks, normalizeUnit, type MatchTruck } from "./match";
import type { TelematicsVehicle } from "./types";

const T = (id: string, unit: string, vin: string | null = null, ext: string | null = null): MatchTruck => ({
  id,
  unit_number: unit,
  vin,
  external_vehicle_id: ext,
});
const V = (externalId: string, name: string, vin: string | null = null): TelematicsVehicle => ({
  externalId,
  name,
  vin,
  plate: null,
});

describe("normalizeUnit", () => {
  it("trims, uppercases, strips a leading TRUCK, UNIT or # and collapses spaces", () => {
    expect(normalizeUnit(" truck #1041 ")).toBe("1041");
    expect(normalizeUnit("Unit 10-41")).toBe("10-41");
    expect(normalizeUnit("#1041")).toBe("1041");
    expect(normalizeUnit("TRUCK1041")).toBe("1041");
    expect(normalizeUnit("1041  a")).toBe("1041 A");
    expect(normalizeUnit("Truckee 7")).toBe("TRUCKEE 7");
    expect(normalizeUnit("Cascadia")).toBe("CASCADIA");
  });
});

describe("matchTrucks", () => {
  it("matches by stored id, then unit number, then VIN, and reports ambiguity", () => {
    const r = matchTrucks(
      [T("t1", "1041", null, "s-9"), T("t2", "1042"), T("t3", "1043", "1FUJHHDR2NLMK1234"), T("t4", "1044")],
      [V("s-9", "Old name"), V("s-2", "1042"), V("s-3", "Cascadia", "1fujhhdr2nlmk1234"), V("s-5", "1050"), V("s-6", "1044"), V("s-7", "1044")],
    );
    expect(r.matched).toEqual([
      { truckId: "t1", externalId: "s-9", via: "external_id" },
      { truckId: "t2", externalId: "s-2", via: "unit_number" },
      { truckId: "t3", externalId: "s-3", via: "vin" },
    ]);
    expect(r.ambiguous).toEqual([
      { externalId: "s-6", name: "1044", reason: "duplicate_vehicle_name", truckIds: ["t4"] },
      { externalId: "s-7", name: "1044", reason: "duplicate_vehicle_name", truckIds: ["t4"] },
    ]);
    expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["s-5"]);
    expect(r.trucksWithoutVehicle).toEqual([{ truckId: "t4", unit: "1044" }]);
  });

  it("reports a unit held by two trucks", () => {
    expect(matchTrucks([T("a", "1041"), T("b", "1041")], [V("s-1", "1041")]).ambiguous[0]).toMatchObject({
      reason: "duplicate_truck_unit",
      truckIds: ["a", "b"],
    });
  });

  it("reports a unit and a VIN pointing at different trucks", () => {
    const r = matchTrucks([T("a", "1041"), T("b", "1042", "1FUJHHDR2NLMK1234")], [V("s-1", "1041", "1FUJHHDR2NLMK1234")]);
    expect(r.ambiguous[0]).toMatchObject({ reason: "unit_vin_conflict", truckIds: ["a", "b"] });
    expect(r.matched).toEqual([]);
  });

  it("two trucks without VIN linked by id to two vehicles sharing a VIN are both matched, not ambiguous", () => {
    const vin = "1FUJHHDR2NLMK1234";
    const r = matchTrucks([T("a", "501", null, "s-1"), T("b", "502", null, "s-2")], [V("s-1", "501 Ivan", vin), V("s-2", "502 Petro", vin)]);
    expect(r.matched).toEqual([
      { truckId: "a", externalId: "s-1", via: "external_id" },
      { truckId: "b", externalId: "s-2", via: "external_id" },
    ]);
    expect(r.ambiguous).toEqual([]);
    expect(r.unknownVehicles).toEqual([]);
  });

  it("never re-matches a truck with a stored id by unit", () => {
    const r = matchTrucks([T("a", "1041", null, "s-1")], [V("s-2", "1041")]);
    expect(r.matched).toEqual([]);
    expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["s-2"]);
    expect(r.trucksWithoutVehicle).toEqual([{ truckId: "a", unit: "1041" }]);
  });

  it("matches a vehicle whose name and VIN point at the same truck by unit", () => {
    const r = matchTrucks([T("a", "1041", "1FUJHHDR2NLMK1234")], [V("s-1", "Truck 1041", "1FUJHHDR2NLMK1234")]);
    expect(r.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
    expect(r.ambiguous).toEqual([]);
  });

  it("matches nothing when two vehicles claim the same truck", () => {
    const r = matchTrucks([T("a", "1041", "1FUJHHDR2NLMK1234")], [V("s-1", "1041"), V("s-2", "Cascadia", "1FUJHHDR2NLMK1234")]);
    expect(r.matched).toEqual([]);
    expect(r.ambiguous).toEqual([
      { externalId: "s-1", name: "1041", reason: "unit_vin_conflict", truckIds: ["a"] },
      { externalId: "s-2", name: "Cascadia", reason: "unit_vin_conflict", truckIds: ["a"] },
    ]);
    expect(r.trucksWithoutVehicle).toEqual([{ truckId: "a", unit: "1041" }]);
  });

  it("matches nothing when two trucks store the same vehicle id", () => {
    const r = matchTrucks([T("a", "1041", null, "s-1"), T("b", "1042", null, "s-1")], [V("s-1", "1041")]);
    expect(r.matched).toEqual([]);
    expect(r.ambiguous).toEqual([{ externalId: "s-1", name: "1041", reason: "duplicate_truck_unit", truckIds: ["a", "b"] }]);
  });

  it("leaves duplicate names that no truck holds as unknown vehicles", () => {
    const r = matchTrucks([], [V("s-2", "1099"), V("s-1", "1099")]);
    expect(r.ambiguous).toEqual([]);
    expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["s-1", "s-2"]);
  });

  it("ignores a blank name and a blank VIN", () => {
    const r = matchTrucks([T("a", "1041", "")], [V("s-1", "  "), V("s-2", "Truck", "")]);
    expect(r.matched).toEqual([]);
    expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["s-1", "s-2"]);
  });

  describe("a unit match against the VINs", () => {
    const VIN_A = "AAAAAAAAAAAAAAAAA";
    const VIN_B = "BBBBBBBBBBBBBBBBB";

    it("does not link by unit when both VINs are present and differ", () => {
      const r = matchTrucks([T("a", "1041", VIN_A)], [V("s-1", "1041", VIN_B)]);
      expect(r.matched).toEqual([]);
      expect(r.ambiguous).toEqual([{ externalId: "s-1", name: "1041", reason: "unit_vin_conflict", truckIds: ["a"] }]);
      expect(r.unknownVehicles).toEqual([]);
      expect(r.trucksWithoutVehicle).toEqual([{ truckId: "a", unit: "1041" }]);
    });

    it("links by unit when the truck has no VIN", () => {
      for (const vin of [null, "", "   "]) {
        const r = matchTrucks([T("a", "1041", vin)], [V("s-1", "1041", VIN_B)]);
        expect(r.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
        expect(r.ambiguous).toEqual([]);
      }
    });

    it("links by unit when the vehicle has no VIN", () => {
      for (const vin of [null, "", "   "]) {
        const r = matchTrucks([T("a", "1041", VIN_A)], [V("s-1", "1041", vin)]);
        expect(r.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
        expect(r.ambiguous).toEqual([]);
      }
    });

    it("links by unit when the VINs are equal ignoring case and spaces", () => {
      const r = matchTrucks([T("a", "1041", "1fujhhdr2nlmk1234")], [V("s-1", "1041", " 1FUJHHDR2NLMK1234 ")]);
      expect(r.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
      expect(r.ambiguous).toEqual([]);
    });
  });

  describe("a VIN carried by more than one vehicle", () => {
    const X1 = "1FUJHHDR2NLMK1234";

    it("is never used for a VIN match and reports every vehicle carrying it", () => {
      const r = matchTrucks([T("a", "1041"), T("b", "1042", X1)], [V("s1", "1041", X1), V("s2", "Cas", X1)]);
      expect(r.matched).toEqual([]);
      expect(r.ambiguous).toEqual([
        { externalId: "s1", name: "1041", reason: "duplicate_vehicle_vin", truckIds: ["a", "b"] },
        { externalId: "s2", name: "Cas", reason: "duplicate_vehicle_vin", truckIds: ["b"] },
      ]);
      expect(r.unknownVehicles).toEqual([]);
      expect(r.trucksWithoutVehicle.map((t) => t.truckId)).toEqual(["a", "b"]);
    });

    it("labels two vehicles reaching one truck by the same VIN as a duplicate VIN, ignoring case", () => {
      const r = matchTrucks([T("b", "1042", X1)], [V("s1", "Cascadia", X1), V("s2", "Cas", X1.toLowerCase())]);
      expect(r.matched).toEqual([]);
      expect(r.ambiguous.map((a) => [a.externalId, a.reason, a.truckIds])).toEqual([
        ["s1", "duplicate_vehicle_vin", ["b"]],
        ["s2", "duplicate_vehicle_vin", ["b"]],
      ]);
    });

    it("blocks a unit match too, since the provider's data for that VIN is broken", () => {
      const r = matchTrucks([T("a", "1041")], [V("s1", "1041", X1), V("s2", "Cas", X1)]);
      expect(r.matched).toEqual([]);
      expect(r.ambiguous.map((a) => [a.externalId, a.reason, a.truckIds])).toEqual([
        ["s1", "duplicate_vehicle_vin", ["a"]],
        ["s2", "duplicate_vehicle_vin", []],
      ]);
    });

    it("does not undo a stored-id link", () => {
      const r = matchTrucks([T("a", "1041", null, "s1")], [V("s1", "1041", X1), V("s2", "Cas", X1)]);
      expect(r.matched).toEqual([{ truckId: "a", externalId: "s1", via: "external_id" }]);
      expect(r.ambiguous.map((a) => [a.externalId, a.reason])).toEqual([["s2", "duplicate_vehicle_vin"]]);
    });
  });

  it("treats a blank stored vehicle id as absent", () => {
    for (const ext of ["", "   "]) {
      const r = matchTrucks([T("a", "1041", null, ext)], [V("s-1", "1041")]);
      expect(r.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
      expect(r.unknownVehicles).toEqual([]);
    }
  });

  it("keeps the first of vehicles that repeat an externalId", () => {
    const byStored = matchTrucks([T("a", "1041", null, "s-1")], [V("s-1", "1041"), V("s-1", "1041")]);
    expect(byStored.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "external_id" }]);
    expect(byStored.ambiguous).toEqual([]);

    const byUnit = matchTrucks([T("a", "1041")], [V("s-1", "1041"), V("s-1", "1041")]);
    expect(byUnit.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
    expect(byUnit.ambiguous).toEqual([]);

    const first = matchTrucks([T("a", "1041"), T("b", "1042")], [V("s-1", "1041"), V("s-1", "1042")]);
    expect(first.matched).toEqual([{ truckId: "a", externalId: "s-1", via: "unit_number" }]);
    expect(first.unknownVehicles).toEqual([]);
  });

  it("sorts every output array", () => {
    const r = matchTrucks(
      [T("x", "1100"), T("y", "999"), T("z", "1000")],
      [V("s-10", "1100"), V("s-9", "999"), V("s-30", "5"), V("s-4", "6")],
    );
    expect(r.matched.map((m) => m.truckId)).toEqual(["y", "x"]);
    expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["s-4", "s-30"]);
    expect(r.trucksWithoutVehicle).toEqual([{ truckId: "z", unit: "1000" }]);
  });
});
