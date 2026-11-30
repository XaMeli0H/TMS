import type { PlannerDriverDetails, PlannerDriverRow } from "@/types/database";
import { applyBoardFilters, boardTitle, parseBoardFilters, type BoardFilters } from "./filters";

const TZ = "America/Chicago";
const ALL: BoardFilters = { dispatcher: "all", equipment: null, state: null, availableBy: null };

const row = (id: string, over: Partial<PlannerDriverRow & PlannerDriverDetails> = {}): PlannerDriverRow & PlannerDriverDetails => ({
  driver_id: id,
  organization_id: "org",
  driver_number: `D-${id}`,
  driver_name: `Driver ${id}`,
  driver_status: "active",
  truck_id: null,
  truck_unit: null,
  driver_cdl_expires_on: null,
  driver_medical_card_expires_on: null,
  dispatcher_member_id: null,
  dispatcher_name: null,
  co_seat_driver_name: null,
  trailer_id: null,
  trailer_unit: null,
  equipment_type: null,
  next_available_city: "Dallas",
  next_available_state: "TX",
  next_available_at: "2026-12-03T20:00:00Z",
  ...over,
});
const ids = (rows: { driver_id: string }[]) => rows.map((r) => r.driver_id);

describe("parseBoardFilters (dispatchers Task 7)", () => {
  it("defaults to my board when the member is someone's dispatcher, else all", () => {
    expect(parseBoardFilters({}, true).dispatcher).toBe("me");
    expect(parseBoardFilters({}, false).dispatcher).toBe("all");
    expect(parseBoardFilters({ dispatcher: "all" }, true).dispatcher).toBe("all");
  });

  it("reads none, a member id, the equipment, the state and the date; drops what is malformed", () => {
    const id = "6f1c7f0e-8a4b-4c1d-9a7e-2b3c4d5e6f70";
    expect(parseBoardFilters({ dispatcher: "none" }, true).dispatcher).toBe("none");
    expect(parseBoardFilters({ dispatcher: id }, true).dispatcher).toBe(id);
    expect(parseBoardFilters({ dispatcher: "x'; drop" }, false).dispatcher).toBe("all");
    expect(parseBoardFilters({ equipment: "reefer", state: "tx", available_by: "2026-12-03" }, false)).toEqual({ dispatcher: "all", equipment: "reefer", state: "TX", availableBy: "2026-12-03" });
    expect(parseBoardFilters({ equipment: "", state: "Texas", available_by: "12/03/2026" }, false)).toEqual(ALL);
  });
});

describe("applyBoardFilters (dispatchers Task 7)", () => {
  it("me keeps my drivers; none keeps the drivers without a dispatcher; an id keeps that member's", () => {
    const rows = [row("a", { dispatcher_member_id: "m1" }), row("b", { dispatcher_member_id: "m2" }), row("c")];
    expect(ids(applyBoardFilters(rows, { ...ALL, dispatcher: "me" }, "m1", TZ))).toEqual(["a"]);
    expect(ids(applyBoardFilters(rows, { ...ALL, dispatcher: "none" }, "m1", TZ))).toEqual(["c"]);
    expect(ids(applyBoardFilters(rows, { ...ALL, dispatcher: "m2" }, "m1", TZ))).toEqual(["b"]);
    expect(ids(applyBoardFilters(rows, ALL, "m1", TZ))).toEqual(["a", "b", "c"]);
  });

  it("state keeps only the drivers next available in that state; equipment only that trailer type", () => {
    const rows = [row("a"), row("b", { next_available_state: "OK", equipment_type: "reefer" }), row("c", { next_available_state: null })];
    expect(ids(applyBoardFilters(rows, { ...ALL, state: "TX" }, "m1", TZ))).toEqual(["a"]);
    expect(ids(applyBoardFilters(rows, { ...ALL, equipment: "reefer" }, "m1", TZ))).toEqual(["b"]);
  });

  it("available by compares the room-local date of next_available_at", () => {
    // 2026-12-03 22:00 CST = 12-04 04:00Z (kept); 2026-12-04 01:00 CST = 12-04 07:00Z (dropped).
    const rows = [row("late-3rd", { next_available_at: "2026-12-04T04:00:00Z" }), row("early-4th", { next_available_at: "2026-12-04T07:00:00Z" })];
    expect(ids(applyBoardFilters(rows, { ...ALL, availableBy: "2026-12-03" }, "m1", TZ))).toEqual(["late-3rd"]);
  });
});

describe("boardTitle (dispatchers Task 7)", () => {
  it("is My board only for the me filter", () => {
    expect(boardTitle({ ...ALL, dispatcher: "me" })).toBe("My board");
    expect(boardTitle(ALL)).toBe("Planner");
    expect(boardTitle({ ...ALL, dispatcher: "none" })).toBe("Planner");
  });
});
