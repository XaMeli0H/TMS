import { crewFromTruck, crewLabel, defaultDispatcher } from "./defaults";

describe("defaultDispatcher", () => {
  it("keeps a chosen dispatcher, else takes the driver's", () => {
    expect(defaultDispatcher("m1", { fleet_manager_member_id: "m2" })).toBe("m1");
    expect(defaultDispatcher(null, { fleet_manager_member_id: "m2" })).toBe("m2");
    expect(defaultDispatcher(null, { fleet_manager_member_id: null })).toBeNull();
    expect(defaultDispatcher(null, null)).toBeNull();
  });
});

describe("crewFromTruck", () => {
  const truck = { primary_driver_id: "a", co_driver_id: "b" };
  it("fills both seats of an empty crew", () => {
    expect(crewFromTruck({ driverId: null, coDriverId: null }, truck)).toEqual({ driverId: "a", coDriverId: "b" });
  });
  it("keeps a set driver and gives the co-driver the truck's other seat", () => {
    expect(crewFromTruck({ driverId: "b", coDriverId: null }, truck)).toEqual({ driverId: "b", coDriverId: "a" });
  });
  it("keeps a set co-driver", () => {
    expect(crewFromTruck({ driverId: null, coDriverId: "z" }, truck)).toEqual({ driverId: "a", coDriverId: "z" });
  });
  it("a driver not on the truck gets no co-driver from it", () => {
    expect(crewFromTruck({ driverId: "x", coDriverId: null }, truck)).toEqual({ driverId: "x", coDriverId: null });
  });
  it("a solo truck leaves the co-driver empty", () => {
    expect(crewFromTruck({ driverId: null, coDriverId: null }, { primary_driver_id: "a", co_driver_id: null })).toEqual({ driverId: "a", coDriverId: null });
    expect(crewFromTruck({ driverId: null, coDriverId: null }, { primary_driver_id: null, co_driver_id: null })).toEqual({ driverId: null, coDriverId: null });
  });
});

describe("crewLabel", () => {
  it("joins a team, a solo driver alone, nothing as empty", () => {
    expect(crewLabel("Lee", "Ortiz")).toBe("Lee / Ortiz");
    expect(crewLabel("Lee", null)).toBe("Lee");
    expect(crewLabel(null, null)).toBe("");
    expect(crewLabel(null, "Ortiz")).toBe("Ortiz");
  });
});
