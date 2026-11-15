import { describe, expect, it } from "vitest";
import { splitVehicleName } from "./vehicle-name";

describe("splitVehicleName", () => {
  it("takes the first token with a digit as the unit and keeps the rest in order", () => {
    expect(splitVehicleName("024 - 8530 Rafael VD")).toEqual({ unit: "024", label: "8530 Rafael VD" });
    expect(splitVehicleName("Dmytro-074")).toEqual({ unit: "074", label: "Dmytro" });
    expect(splitVehicleName("VDT 020 Angel -- 9950")).toEqual({ unit: "020", label: "VDT Angel 9950" });
    expect(splitVehicleName("s7653 Jon")).toEqual({ unit: "S7653", label: "Jon" });
  });

  it("returns a bare number without a label", () => {
    expect(splitVehicleName(" 1034 ")).toEqual({ unit: "1034", label: null });
  });

  it("has no unit when the name holds no digit, an over-long token or a non-string", () => {
    expect(splitVehicleName("Spare truck")).toEqual({ unit: null, label: "Spare truck" });
    expect(splitVehicleName("A".repeat(20) + "1 Bob")).toEqual({ unit: null, label: "A".repeat(20) + "1 Bob" });
    expect(splitVehicleName("")).toEqual({ unit: null, label: null });
    expect(splitVehicleName(null)).toEqual({ unit: null, label: null });
  });

  it("skips a token with digits in another script and keeps it in the label", () => {
    expect(splitVehicleName("Трак١٢ 55 Ivan")).toEqual({ unit: "55", label: "Трак١٢ Ivan" });
  });
});
