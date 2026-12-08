import { assignedHref, assignmentErrorCode, dialogClosedHref, parseAssignForm, periodLabel } from "./assignments";

describe("assignmentErrorCode", () => {
  it("contract values", () => {
    expect(assignmentErrorCode({ code: "P0001", message: "asset_taken" })).toBe("asset_taken");
    expect(assignmentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "equipment_assignments_truck_open_key"' })).toBe("asset_taken");
    expect(assignmentErrorCode({ code: "P0001", message: "driver_inactive" })).toBe("driver_inactive");
    expect(assignmentErrorCode({ code: "42P01", message: "x" })).toBeNull();
  });

  it("maps every stable code the functions raise, and only as the whole message", () => {
    expect(assignmentErrorCode({ code: "P0001", message: "asset_archived" })).toBe("asset_archived");
    expect(assignmentErrorCode({ code: "P0001", message: "seat_primary_required" })).toBe("seat_primary_required");
    expect(assignmentErrorCode({ code: "P0001", message: "not_found" })).toBe("not_found");
    expect(assignmentErrorCode({ code: "P0001", message: "already_closed" })).toBe("not_found");
    expect(assignmentErrorCode({ code: "P0001", message: "asset_taken by someone" })).toBeNull();
    expect(assignmentErrorCode({ code: "42501", message: "asset_taken" })).toBeNull();
    expect(assignmentErrorCode({ message: "asset_taken" })).toBeNull();
  });

  it("maps a race on any of the three open-row indexes to asset_taken, nothing else", () => {
    for (const index of ["equipment_assignments_driver_open_key", "equipment_assignments_trailer_open_key"]) {
      expect(assignmentErrorCode({ code: "23505", message: `duplicate key value violates unique constraint "${index}"` })).toBe("asset_taken");
    }
    expect(assignmentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "equipment_assignments_pkey"' })).toBeNull();
  });
});

describe("assignmentErrorCode: the period exclusion constraints (fix round 2)", () => {
  const excl = (name: string) => ({ code: "23P01", message: `conflicting key value violates exclusion constraint "${name}"` });
  it("an overlap on a unit is asset_taken", () => {
    expect(assignmentErrorCode(excl("equipment_assignments_truck_period_excl"))).toBe("asset_taken");
    expect(assignmentErrorCode(excl("equipment_assignments_trailer_period_excl"))).toBe("asset_taken");
  });
  it("an overlap in a driver's own history is assignment_conflict", () => {
    expect(assignmentErrorCode(excl("equipment_assignments_driver_type_period_excl"))).toBe("assignment_conflict");
  });
  it("any other 23P01 is not ours", () => {
    expect(assignmentErrorCode(excl("bookings_room_period_excl"))).toBeNull();
  });
});

describe("periodLabel", () => {
  it("contract values", () => {
    expect(periodLabel({ started_at: "2026-03-03T15:00:00Z", ended_at: null }, "America/Chicago")).toBe("Mar 3, 2026 – now");
    expect(periodLabel({ started_at: "2026-03-03T15:00:00Z", ended_at: "2026-11-03T04:00:00Z" }, "America/Chicago")).toBe("Mar 3, 2026 – Nov 2, 2026");
  });

  it("uses the room's zone for both ends", () => {
    expect(periodLabel({ started_at: "2026-03-04T03:00:00Z", ended_at: "2026-03-04T03:00:00Z" }, "America/Los_Angeles")).toBe("Mar 3, 2026 – Mar 3, 2026");
  });
});

describe("parseAssignForm", () => {
  const D = "4f1d2c3b-1111-4a2b-9c3d-000000000001";
  const T = "4f1d2c3b-1111-4a2b-9c3d-000000000002";
  it("reads the unit, the take-over box and a trimmed note", () => {
    const r = parseAssignForm({ driver_id: D, asset_type: "truck", asset_id: T, take_over: "on", note: "  Swap at Joliet  " });
    expect(r).toEqual({ ok: true, value: { driver_id: D, asset_type: "truck", asset_id: T, take_over: true, note: "Swap at Joliet", seat: null } });
  });
  it("requires a unit, refuses an unknown type and a long note", () => {
    const r = parseAssignForm({ driver_id: D, asset_type: "tractor", asset_id: "", note: "x".repeat(501) });
    expect(r).toEqual({ ok: false, fieldErrors: { asset_type: "invalid", asset_id: "required", note: "too_long" } });
  });
});

describe("assignedHref", () => {
  it("keeps the list, opens the driver and closes the dialog", () => {
    expect(assignedHref("/drivers?tab=all&id=x&assign=truck", "d1")).toBe("/drivers?tab=all&id=d1");
  });
  it("never leaves /drivers for an outside or foreign path", () => {
    expect(assignedHref("https://evil.example/x", "d1")).toBe("/drivers?id=d1");
    expect(assignedHref("/loads?assign=truck", "d1")).toBe("/drivers?id=d1");
  });
  it("from a truck or trailer card or the Fleet board, goes back there with the dialog closed (trailer hooks, Task 4)", () => {
    expect(assignedHref("/trucks?tab=all&id=t1&assign=co", "d1")).toBe("/trucks?tab=all&id=t1");
    expect(assignedHref("/trailers?id=r1&assign=driver", "d1")).toBe("/trailers?id=r1");
    expect(assignedHref("/fleet?assign=driver&truck=t1", "d1")).toBe("/fleet?truck=t1");
  });
});

describe("dialogClosedHref", () => {
  it("keeps the page and its params, drops the dialog params", () => {
    expect(dialogClosedHref("/trucks?tab=all&id=t1&hook=trailer", "/fleet")).toBe("/trucks?tab=all&id=t1");
    expect(dialogClosedHref("/trailers?id=r1&assign=driver&hook=truck", "/fleet")).toBe("/trailers?id=r1");
    expect(dialogClosedHref("/fleet?hook=trailer", "/fleet")).toBe("/fleet");
    expect(dialogClosedHref("/fleet?edit=1&hook_truck=t1&page=2", "/fleet")).toBe("/fleet?edit=1&page=2");
  });
  it("falls back for a missing or outside path", () => {
    expect(dialogClosedHref(undefined, "/fleet")).toBe("/fleet");
    expect(dialogClosedHref("https://evil.example/x", "/fleet")).toBe("/fleet");
    expect(dialogClosedHref("//evil.example/x", "/trucks")).toBe("/trucks");
  });
});

describe("the drivers list reads the current equipment (Task 4)", async () => {
  const { DRIVER_LIST } = await import("@/lib/drivers/list");
  it("sorts Truck by truck_unit and Trailer by trailer_unit, and selects the six appended view columns", () => {
    expect(DRIVER_LIST.sort).toMatchObject({ truck: "truck_unit", trailer: "trailer_unit" });
    expect(DRIVER_LIST.select.endsWith("fleet_manager_name, truck_id, truck_unit, truck_since, trailer_id, trailer_unit, trailer_since")).toBe(true);
  });
});
