import { describe, expect, it } from "vitest";
import { driverRefusal, expiredDriverPapers, expiredUnitPapers, isExpired, ownUnitBlocked, placeRefusal, unitRefusal } from "./assign-rules";

const TODAY = "2026-11-16";

describe("isExpired", () => {
  it("is a date before today; today itself and later are still good", () => {
    expect(isExpired("2026-11-15", TODAY)).toBe(true);
    expect(isExpired("2026-11-16", TODAY)).toBe(false);
    expect(isExpired("2026-12-01", TODAY)).toBe(false);
  });
  it("a missing date never blocks: unknown is not expired", () => {
    expect(isExpired(null, TODAY)).toBe(false);
    expect(isExpired(undefined, TODAY)).toBe(false);
    expect(isExpired("", TODAY)).toBe(false);
  });
});

describe("expired papers from dates (the rule of load_form_options' `expired`)", () => {
  it("a driver: CDL then medical card", () => {
    expect(expiredDriverPapers({ cdl_expires_on: "2026-11-01", medical_card_expires_on: "2025-01-01" }, TODAY)).toEqual(["cdl", "medical_card"]);
    expect(expiredDriverPapers({ cdl_expires_on: TODAY, medical_card_expires_on: null }, TODAY)).toEqual([]);
    expect(expiredDriverPapers({}, TODAY)).toEqual([]);
  });
  it("a unit: inspection then registration", () => {
    expect(expiredUnitPapers({ annual_inspection_expires_on: "2026-11-15", registration_expires_on: "2026-11-15" }, TODAY)).toEqual(["inspection", "registration"]);
    expect(expiredUnitPapers({ annual_inspection_expires_on: null, registration_expires_on: "2027-01-01" }, TODAY)).toEqual([]);
  });
});

describe("driverRefusal: the order of sync_load_assignment", () => {
  it("an active driver with good papers can be chosen", () => {
    expect(driverRefusal({ status: "active", expired: [] })).toBeNull();
    // No status (fixtures) reads as active.
    expect(driverRefusal({})).toBeNull();
  });
  it("terminated or archived first, then any status that is not active", () => {
    expect(driverRefusal({ status: "terminated" })?.code).toBe("driver_inactive");
    expect(driverRefusal({ status: "active", archived: true })?.code).toBe("driver_inactive");
    for (const status of ["pre_hire", "lead", "suspended"]) expect(driverRefusal({ status, expired: ["cdl"] })).toEqual({ code: "driver_not_active", reason: "not active" });
  });
  it("then the CDL, then the medical card", () => {
    expect(driverRefusal({ status: "active", expired: ["cdl", "medical_card"] })).toEqual({ code: "driver_cdl_expired", reason: "CDL expired" });
    expect(driverRefusal({ status: "active", expired: ["medical_card"] })).toEqual({ code: "driver_medical_card_expired", reason: "medical card expired" });
  });
  it("reads `expired` defensively", () => {
    expect(driverRefusal({ status: "active", expired: "cdl" })).toBeNull();
    expect(driverRefusal({ status: "active", expired: null })).toBeNull();
  });
});

describe("unitRefusal and placeRefusal", () => {
  it("a unit: inspection, then registration; its status is not a refusal", () => {
    expect(unitRefusal({ expired: ["registration", "inspection"] })).toEqual({ code: "unit_inspection_expired", reason: "annual inspection expired" });
    expect(unitRefusal({ expired: ["registration"] })).toEqual({ code: "unit_registration_expired", reason: "registration expired" });
    expect(unitRefusal({ expired: [] })).toBeNull();
    expect(unitRefusal({})).toBeNull();
  });
  it("a banned place", () => {
    expect(placeRefusal({ is_banned: true })).toEqual({ code: "place_banned", reason: "banned" });
    expect(placeRefusal({ is_banned: false })).toBeNull();
  });
});

describe("ownUnitBlocked (the driver's own truck or trailer)", () => {
  const trucks = [
    { id: "t1", unit_number: "1031", expired: ["inspection"] },
    { id: "t2", unit_number: "1032", expired: [] },
  ];
  const trailers = [
    { id: "r1", unit_number: "53-07", expired: ["registration"] },
    { id: "r2", unit_number: "53-08" },
  ];
  it("names the unit and the paper, truck first", () => {
    expect(ownUnitBlocked({ truck_id: "t1", trailer_id: "r1" }, { trucks, trailers })).toBe("Can't assign: truck 1031 inspection expired");
    expect(ownUnitBlocked({ truck_id: "t2", trailer_id: "r1" }, { trucks, trailers })).toBe("Can't assign: trailer 53-07 registration expired");
  });
  it("null when the units are fine, missing or unknown", () => {
    expect(ownUnitBlocked({ truck_id: "t2", trailer_id: "r2" }, { trucks, trailers })).toBeNull();
    expect(ownUnitBlocked({ truck_id: null, trailer_id: null }, { trucks, trailers })).toBeNull();
    expect(ownUnitBlocked({ truck_id: "x", trailer_id: "y" }, { trucks, trailers })).toBeNull();
  });
});
