import { importNotes, planFleetImport, plannedTruckValues, plateFills, plateOf, runFleetImport, skipReasonText, type ImportInsertResult } from "./fleet-import";
import { matchTrucks, type MatchTruck } from "./match";
import type { TelematicsVehicle } from "./types";

const VIN_A = "1FUJGLDR5CLBP8834";
const VIN_B = "3AKJHHDR7KSKA1234";

function v(externalId: string, name: string, extra: Partial<TelematicsVehicle> = {}): TelematicsVehicle {
  return { externalId, name, vin: null, plate: null, ...extra };
}

function t(id: string, unit: string, extra: Partial<MatchTruck> = {}): MatchTruck {
  return { id, unit_number: unit, vin: null, external_vehicle_id: null, ...extra };
}

describe("planFleetImport", () => {
  it("plans each unmatched vehicle with the name's unit, keeping the rest of the name as the label", () => {
    const plan = planFleetImport([v("1", "024 - 8530 Rafael"), v("2", "Dmytro 074")], []);
    expect(plan.skipped).toEqual([]);
    expect(plan.create).toEqual([
      { externalId: "1", name: "024 - 8530 Rafael", unit: "024", vin: null, make: null, model: null, year: null, label: "8530 Rafael", plate: null, sharedVinWith: null },
      { externalId: "2", name: "Dmytro 074", unit: "074", vin: null, make: null, model: null, year: null, label: "Dmytro", plate: null, sharedVinWith: null },
    ]);
  });

  it("leaves out vehicles already matched to a truck, by stored id, unit or VIN", () => {
    const trucks = [t("a", "100", { external_vehicle_id: "1" }), t("b", "200"), t("c", "300", { vin: VIN_A })];
    const plan = planFleetImport([v("1", "Anything 9"), v("2", "200"), v("3", "Other", { vin: VIN_A }), v("4", "400")], trucks);
    expect(plan.create.map((p) => p.externalId)).toEqual(["4"]);
    expect(plan.skipped).toEqual([]);
  });

  it("offers two vehicles sharing a VIN, each with its own unit, without a VIN and naming the other", () => {
    const plan = planFleetImport([v("1", "501 Ivan", { vin: VIN_A }), v("2", "502 Petro", { vin: VIN_A })], []);
    expect(plan.skipped).toEqual([]);
    expect(plan.create.map((p) => [p.externalId, p.unit, p.vin, p.sharedVinWith])).toEqual([
      ["1", "501", null, "502 Petro"],
      ["2", "502", null, "501 Ivan"],
    ]);
    expect(plannedTruckValues(plan.create[0])).toMatchObject({ vin: null, external_vehicle_id: "1" });
  });

  it("a shared VIN that is not even a valid VIN is noted the same way", () => {
    const plan = planFleetImport([v("1", "11", { vin: "00000000000000000" }), v("2", "12", { vin: "00000000000000000" }), v("3", "13", { vin: "0" })], []);
    expect(plan.create.map((p) => [p.unit, p.vin, p.sharedVinWith])).toEqual([
      ["11", null, "12"],
      ["12", null, "11"],
      ["13", null, null],
    ]);
  });

  it("vehicles sharing a VIN are still skipped for their other problems", () => {
    const plan = planFleetImport(
      [v("1", "Spare", { vin: VIN_A }), v("2", "601", { vin: VIN_A }), v("3", "601 B", { vin: VIN_A }), v("4", "1041", { vin: VIN_A }), v("x".repeat(65), "602", { vin: VIN_A })],
      [t("a", "1041", { external_vehicle_id: "elsewhere" })],
    );
    expect(plan.create.map((p) => p.externalId)).toEqual(["2"]);
    expect(plan.skipped.map((s) => [s.externalId, s.reason, s.other])).toEqual([
      ["1", "no_unit", null],
      ["3", "same_unit", "601"],
      ["4", "unit_taken", null],
      ["x".repeat(65), "id_too_long", null],
    ]);
  });

  it("vehicles sharing a VIN an existing truck of the room carries are skipped as VIN already used", () => {
    const plan = planFleetImport([v("1", "701", { vin: VIN_A }), v("2", "702", { vin: VIN_A })], [t("a", "900", { vin: VIN_A, external_vehicle_id: "elsewhere" })]);
    expect(plan.create).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(["vin_taken", "vin_taken"]);
  });

  it("once added, the two trucks without VIN are matched by their stored ids; nothing is left to add", () => {
    const vehicles = [v("1", "501 Ivan", { vin: VIN_A }), v("2", "502 Petro", { vin: VIN_A })];
    const plan = planFleetImport(vehicles, [t("a", "501", { external_vehicle_id: "1" }), t("b", "502", { external_vehicle_id: "2" })]);
    expect(plan).toEqual({ create: [], skipped: [], vehicles: 2, matched: 2 });
  });

  it("lists two vehicles with one name the matcher cannot tell apart, naming the other", () => {
    const plan = planFleetImport([v("1", "Unit 600"), v("2", "600")], [t("a", "600")]);
    expect(plan.skipped).toEqual([
      { externalId: "1", name: "Unit 600", reason: "same_unit", other: "600" },
      { externalId: "2", name: "600", reason: "same_unit", other: "Unit 600" },
    ]);
    expect(skipReasonText(plan.skipped[0])).toBe("Same number as another vehicle (600)");
  });

  it("lists the matcher's truck-side ambiguities in plain words", () => {
    // Two trucks with one stored vehicle id; a name and a VIN pointing at different trucks.
    const plan = planFleetImport(
      [v("1", "Anything"), v("2", "700", { vin: VIN_B })],
      [t("a", "100", { external_vehicle_id: "1" }), t("b", "101", { external_vehicle_id: "1" }), t("c", "700"), t("d", "701", { vin: VIN_B })],
    );
    expect(plan.skipped.map((x) => [x.externalId, x.reason, skipReasonText(x)])).toEqual([
      ["1", "trucks_claim", "More than one truck claims this vehicle"],
      ["2", "unit_vin_conflict", "Unit number and VIN point to different trucks"],
    ]);
  });

  it("accounts for every provider vehicle: matched + can be added + cannot = vehicles", () => {
    const trucks = [t("a", "100", { external_vehicle_id: "m1" }), t("b", "200")];
    const vehicles = [v("m1", "x"), v("m2", "200"), v("n1", "300"), v("s1", "Spare"), v("d1", "501", { vin: VIN_A }), v("d2", "502", { vin: VIN_A }), v("m1", "repeat")];
    const plan = planFleetImport(vehicles, trucks);
    expect({ vehicles: plan.vehicles, matched: plan.matched, create: plan.create.length, skipped: plan.skipped.length }).toEqual({ vehicles: 6, matched: 2, create: 3, skipped: 1 });
    expect(plan.matched + plan.create.length + plan.skipped.length).toBe(plan.vehicles);
  });

  it("skips a name without a number", () => {
    const plan = planFleetImport([v("1", "Spare tractor"), v("2", "")], []);
    expect(plan.create).toEqual([]);
    expect(plan.skipped).toEqual([
      { externalId: "1", name: "Spare tractor", reason: "no_unit", other: null },
      { externalId: "2", name: "", reason: "no_unit", other: null },
    ]);
  });

  it("skips a unit a non-archived truck already has (the list holds only non-archived ones)", () => {
    // "1041 John" does not match truck 1041 by name, but its unit is 1041.
    const plan = planFleetImport([v("1", "1041 John")], [t("a", "1041", { external_vehicle_id: "other" })]);
    expect(plan.skipped).toEqual([{ externalId: "1", name: "1041 John", reason: "unit_taken", other: null }]);
  });

  it("the first vehicle in provider order takes a unit; later ones are skipped naming it, whatever their ids", () => {
    const plan = planFleetImport([v("z", "77 Anna"), v("a", "77 Boris"), v("m", "78")], []);
    expect(plan.create.map((p) => [p.externalId, p.unit])).toEqual([
      ["z", "77"],
      ["m", "78"],
    ]);
    expect(plan.skipped).toEqual([{ externalId: "a", name: "77 Boris", reason: "same_unit", other: "77 Anna" }]);
    expect(skipReasonText(plan.skipped[0])).toBe("Same number as another vehicle (77 Anna)");
    // Stable: the same input gives the same plan.
    expect(planFleetImport([v("z", "77 Anna"), v("a", "77 Boris"), v("m", "78")], [])).toEqual(plan);
  });

  it("plans a repeated vehicle id once", () => {
    expect(planFleetImport([v("1", "10"), v("1", "11")], []).create.map((p) => p.unit)).toEqual(["10"]);
  });

  it("keeps a valid, unique VIN, upper-cased", () => {
    const plan = planFleetImport([v("1", "10", { vin: ` ${VIN_A.toLowerCase()} ` })], []);
    expect(plan.create[0].vin).toBe(VIN_A);
  });

  it("drops an invalid VIN but still adds the truck", () => {
    const plan = planFleetImport([v("1", "10", { vin: "1FUJGLDR5CLBP883" }), v("2", "11", { vin: "1FUJGLDR5CLBP88I4" })], []);
    expect(plan.create.map((p) => [p.unit, p.vin])).toEqual([
      ["10", null],
      ["11", null],
    ]);
  });

  it("skips a vehicle whose VIN an existing truck carries (that truck has another link)", () => {
    const plan = planFleetImport([v("1", "10", { vin: VIN_B })], [t("a", "900", { vin: VIN_B, external_vehicle_id: "elsewhere" })]);
    expect(plan.create).toEqual([]);
    expect(plan.skipped).toEqual([{ externalId: "1", name: "10", reason: "vin_taken", other: null }]);
  });

  it("a vehicle skipped for its VIN does not take its unit", () => {
    const plan = planFleetImport([v("1", "10", { vin: VIN_B }), v("2", "10 B")], [t("a", "900", { vin: VIN_B, external_vehicle_id: "elsewhere" })]);
    expect(plan.create.map((p) => [p.externalId, p.unit])).toEqual([["2", "10"]]);
  });

  it("trims make and model to 60 characters and keeps a year only within 1980..2100", () => {
    const long = "M".repeat(70);
    const plan = planFleetImport(
      [
        v("1", "10", { make: ` ${long} `, model: "Cascadia", year: 2021 }),
        v("2", "11", { make: "  ", year: 1979 }),
        v("3", "12", { year: 2101 }),
        v("4", "13", { year: 1980 }),
        v("5", "14", { year: 2100.5 }),
      ],
      [],
    );
    expect(plan.create[0]).toMatchObject({ make: "M".repeat(60), model: "Cascadia", year: 2021 });
    expect(plan.create.map((p) => p.year)).toEqual([2021, null, null, 1980, null]);
    expect(plan.create[1].make).toBeNull();
  });

  it("every planned unit satisfies the trucks table's check", () => {
    const plan = planFleetImport([v("1", "abc123def"), v("2", "x".repeat(25) + " 9")], []);
    for (const p of plan.create) expect(p.unit).toMatch(/^[A-Z0-9-]{1,20}$/);
    expect(plan.create.map((p) => p.unit)).toEqual(["ABC123DEF", "9"]);
  });

  it("lists a vehicle id longer than the column allows as cannot be added", () => {
    expect(planFleetImport([v("x".repeat(65), "10")], [])).toEqual({
      create: [],
      skipped: [{ externalId: "x".repeat(65), name: "10", reason: "id_too_long", other: null }],
      vehicles: 1,
      matched: 0,
    });
  });
});

describe("plannedTruckValues", () => {
  it("is an active truck linked to the vehicle, with the provider's name in the notes and no ownership (the default)", () => {
    const [p] = planFleetImport([v("v-1", "024 - 8530 Rafael", { vin: VIN_A, make: "Volvo", model: "VNL", year: 2020, plate: " ab  1234 " })], []).create;
    expect(plannedTruckValues(p)).toEqual({
      unit_number: "024",
      status: "active",
      vin: VIN_A,
      make: "Volvo",
      model: "VNL",
      year: 2020,
      plate_number: "AB 1234",
      external_vehicle_id: "v-1",
      notes: "Provider name: 024 - 8530 Rafael",
    });
  });

  it("notes stay within 2000 characters", () => {
    expect(importNotes("n".repeat(3000))).toHaveLength(2000);
  });
});

describe("plateOf", () => {
  it("keeps a usable plate as the truck form stores it, else null", () => {
    expect(plateOf(" il  p1041 ")).toBe("IL P1041");
    expect(plateOf("")).toBeNull();
    expect(plateOf("   ")).toBeNull();
    expect(plateOf(null)).toBeNull();
    expect(plateOf(undefined)).toBeNull();
    expect(plateOf("X".repeat(13))).toBeNull();
    expect(plateOf("X".repeat(12))).toBe("X".repeat(12));
    expect(plateOf("AB\u200b12")).toBeNull();
  });
});

describe("runFleetImport (the core shared by Add N trucks and the sweep)", () => {
  const plan = planFleetImport([v("v1", "201", { plate: "p201" }), v("v2", "202"), v("v3", "203"), v("v4", "no number")], []);

  it("inserts every planned truck with plannedTruckValues, counts the plan's refusals and rows taken meanwhile", async () => {
    const seen: Record<string, string | number | null>[] = [];
    const answers: ImportInsertResult[] = [{ kind: "created", id: "t1" }, { kind: "taken" }, { kind: "created", id: "t3", auditFailed: true }];
    const run = await runFleetImport(plan, async (values) => {
      seen.push(values);
      return answers[seen.length - 1];
    });
    expect(seen.map((x) => [x.unit_number, x.plate_number, x.external_vehicle_id])).toEqual([
      ["201", "P201", "v1"],
      ["202", null, "v2"],
      ["203", null, "v3"],
    ]);
    expect(run).toEqual({ created: ["t1", "t3"], skipped: 2, failure: null, auditFailed: true });
  });

  it("stops at a failure (the rest would fail the same way); a throwing insert is a failure", async () => {
    let n = 0;
    const run = await runFleetImport(plan, async () => (++n === 1 ? { kind: "created", id: "t1" } : { kind: "failed", code: "forbidden" }));
    expect(n).toBe(2);
    expect(run).toEqual({ created: ["t1"], skipped: 1, failure: "forbidden", auditFailed: false });
    const thrown = await runFleetImport(plan, async () => {
      throw new Error("network");
    });
    expect(thrown).toMatchObject({ created: [], failure: "internal" });
  });

  it("stops before a row when told to (the deadline), counting the untried rows as skipped", async () => {
    let n = 0;
    const run = await runFleetImport(plan, async () => ({ kind: "created", id: `t${++n}` }), { stop: () => n >= 1 });
    expect(run).toEqual({ created: ["t1"], skipped: 3, failure: null, auditFailed: false });
  });
});

describe("plateFills", () => {
  it("fills only trucks linked by vehicle id whose plate is empty, never a typed one", () => {
    const vehicles = [v("v1", "101", { plate: "p101" }), v("v2", "102", { plate: "p102" }), v("v3", "103", { plate: "p103" }), v("v4", "104", { plate: null })];
    const trucks = [
      { ...t("a", "101", { external_vehicle_id: "v1" }), plate_number: null },
      { ...t("b", "102", { external_vehicle_id: "v2" }), plate_number: "TYPED" },
      // Matched by unit number only: not linked, left alone.
      { ...t("c", "103"), plate_number: "" },
      { ...t("d", "104", { external_vehicle_id: "v4" }), plate_number: "  " },
    ];
    expect(plateFills(vehicles, trucks, matchTrucks(trucks, vehicles).matched)).toEqual([{ truck_id: "a", plate: "P101" }]);
  });
});
