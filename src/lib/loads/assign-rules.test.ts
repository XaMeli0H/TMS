import { describe, expect, it } from "vitest";
import { driverRefusal, expiredDriverPapers, expiredUnitPapers, isExpired, ownUnitBlocked, placeRefusal, unitRefusal, unitWarning } from "./assign-rules";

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

describe("decision 11: unit statuses", () => {
  it("a truck out of service or for sale, a trailer inactive or for sale, is refused before its papers", () => {
    expect(unitRefusal({ status: "out_of_service", expired: ["inspection"] }, "truck")?.code).toBe("unit_out_of_service");
    expect(unitRefusal({ status: "for_sale" }, "truck")).toEqual({ code: "unit_for_sale", reason: "for sale" });
    expect(unitRefusal({ status: "inactive" }, "trailer")).toEqual({ code: "unit_inactive", reason: "inactive" });
    expect(unitRefusal({ status: "for_sale" }, "trailer")?.code).toBe("unit_for_sale");
  });
  it("0029: an inactive truck and a trailer out of service are refused too", () => {
    expect(unitRefusal({ status: "inactive", expired: ["registration"] }, "truck")).toEqual({ code: "unit_inactive", reason: "inactive" });
    expect(unitRefusal({ status: "out_of_service" }, "trailer")).toEqual({ code: "unit_out_of_service", reason: "out of service" });
    expect(ownUnitBlocked({ truck_id: "t", trailer_id: null }, { trucks: [{ id: "t", unit_number: "1045", status: "inactive" }], trailers: [] })).toBe("Can't assign: truck 1045 inactive");
  });
  it("other statuses, an unknown or missing one never block", () => {
    for (const status of ["active", "on_hold", "needs_repair", "nonsense", null, undefined]) expect(unitRefusal({ status }, "truck"), String(status)).toBeNull();
    for (const status of ["active", "needs_repair", "on_hold", undefined]) expect(unitRefusal({ status }, "trailer"), String(status)).toBeNull();
  });
  it("the Planner names the unit and its status", () => {
    expect(ownUnitBlocked({ truck_id: "t", trailer_id: "r" }, { trucks: [{ id: "t", unit_number: "1042", status: "out_of_service" }], trailers: [] })).toBe("Can't assign: truck 1042 out of service");
    expect(ownUnitBlocked({ truck_id: null, trailer_id: "r" }, { trucks: [], trailers: [{ id: "r", unit_number: "27731", status: "inactive" }] })).toBe("Can't assign: trailer 27731 inactive");
  });
  it("warns about a truck on hold, an open repair (with its problem) or a needs-repair status", () => {
    expect(unitWarning({ status: "on_hold" }, "truck")).toBe("On hold");
    expect(unitWarning({ status: "on_hold" }, "trailer")).toBeNull();
    expect(unitWarning({ status: "needs_repair" })).toBe("Needs repair");
    expect(unitWarning({ status: "needs_repair", in_repair: true, repair_problem: "Air leak" })).toBe("In repair: Air leak");
    expect(unitWarning({ status: "on_hold", in_repair: true }, "truck")).toBe("On hold · In repair");
    expect(unitWarning({ in_repair: true, repair_problem: "x".repeat(80) })).toMatch(/^In repair: x{59}…$/);
    expect(unitWarning({ status: "active" })).toBeNull();
  });
});
