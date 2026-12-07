import { describe, expect, it } from "vitest";
import type { PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import { busyDrivers, homeBlocks, readAssigning, spansOverlap, unitBlocks } from "./assigning";
import { buildBoard } from "./board";
import { plannerWeek } from "./week";

const TZ = "America/Chicago";
const NOW = new Date("2026-11-18T15:00:00Z");
const WEEK = plannerWeek("2026-11-16", "2026-11-18", TZ);
const H = 3_600_000;
const t = (day: number, hour: number) => Date.parse("2026-11-16T06:00:00Z") + (day * 24 + hour) * H;
const at = (day: number, hour: number) => new Date(t(day, hour)).toISOString();

const driver = (id: string, name: string): PlannerDriverRow => ({ driver_id: id, organization_id: "org", driver_number: `D-${id}`, driver_name: name, driver_status: "active", truck_id: null, truck_unit: null, driver_cdl_expires_on: null, driver_medical_card_expires_on: null });
const load = (id: string, o: Partial<PlannerLoadRow>): PlannerLoadRow => ({
  id,
  organization_id: "org",
    co_driver_id: null,
    co_driver_name: null,
  load_number: `2611-0000${id}`,
  customer_ref: null,
  status: "assigned",
  driver_id: null,
  customer_name: "TQL",
  first_pickup_city: "Chicago",
  first_pickup_state: "IL",
  first_pickup_at: null,
  first_pickup_end: null,
  first_pickup_tz: TZ,
  last_delivery_city: "Columbus",
  last_delivery_state: "OH",
  last_delivery_at: null,
  last_delivery_end: null,
  trip_start: null,
  trip_end: null,
  ...o,
});

describe("spansOverlap", () => {
  it("is true when each starts before the other ends; touching ends are not an overlap", () => {
    expect(spansOverlap({ start: 0, end: 10 }, { start: 5, end: 15 })).toBe(true);
    expect(spansOverlap({ start: 0, end: 10 }, { start: 2, end: 3 })).toBe(true);
    expect(spansOverlap({ start: 0, end: 10 }, { start: 10, end: 15 })).toBe(false);
    expect(spansOverlap({ start: 10, end: 15 }, { start: 0, end: 10 })).toBe(false);
    expect(spansOverlap({ start: 0, end: 10 }, { start: 11, end: 15 })).toBe(false);
    // A point inside a trip overlaps it; on its edge it does not.
    expect(spansOverlap({ start: 0, end: 10 }, { start: 4, end: 4 })).toBe(true);
    expect(spansOverlap({ start: 0, end: 10 }, { start: 10, end: 10 })).toBe(false);
  });
});

// Load 9 (booked, no driver): Thursday 06:00 → Friday 08:00.
const TARGET = load("9", { status: "booked", trip_start: at(3, 6), trip_end: at(4, 8), first_pickup_at: at(3, 6) });
const LOADS = [
  TARGET,
  load("1", { driver_id: "a", trip_start: at(2, 8), trip_end: at(3, 10) }), // overlaps Thursday morning
  load("2", { driver_id: "b", trip_start: at(2, 8), trip_end: at(3, 6) }), // ends as it starts
  load("3", { driver_id: "c", trip_start: at(4, 8), trip_end: at(5, 8) }), // starts as it ends
  load("4", { driver_id: "d", trip_start: at(3, 0), trip_end: at(3, 20), status: "cancelled" }), // not on the board
  load("5", { driver_id: "e", trip_start: at(3, 12), trip_end: at(3, 14), status: "delivered" }), // drawn: counts
  load("6", { driver_id: "a", trip_start: at(3, 12), trip_end: at(3, 14) }), // a second one for a
  load("7", { status: "booked", trip_start: at(3, 6), trip_end: at(4, 8) }), // no driver
  load("8", { driver_id: "f" }), // no dates
];

describe("busyDrivers", () => {
  it("names each driver with a drawn load over the trip once, sorted; not touching ends, cancelled loads or the load itself", () => {
    expect(busyDrivers(LOADS, "9", { start: t(3, 6), end: t(4, 8) })).toEqual(["a", "e"]);
  });

  it("is empty for a load without dates", () => {
    expect(busyDrivers(LOADS, "9", null)).toEqual([]);
  });

  it("a team load makes both of its drivers busy (Task 2)", () => {
    const team = [load("7", { driver_id: "x", co_driver_id: "y", trip_start: at(3, 0), trip_end: at(3, 12) })];
    expect(busyDrivers(team, "9", { start: t(3, 6), end: t(4, 8) })).toEqual(["x", "y"]);
  });
});

describe("readAssigning", () => {
  const board = buildBoard({ drivers: ["a", "b", "c", "e", "f"].map((id) => driver(id, `Driver ${id}`)), loads: LOADS, boundaries: WEEK.boundaries, tz: TZ, now: NOW });

  it("names the unassigned load being placed, with its number, route, pickup and the busy drivers", () => {
    expect(readAssigning({ value: "9", canEdit: true, board, loads: LOADS })).toEqual({
      assigning: { loadId: "9", loadNumber: "2611-00009", route: "Chicago, IL → Columbus, OH", pickup: "Thu 11/19 6:00 AM", busyDriverIds: ["a", "e"] },
      drop: false,
      missing: false,
    });
  });

  it("is nothing to drop without a value", () => {
    expect(readAssigning({ value: undefined, canEdit: true, board, loads: LOADS })).toEqual({ assigning: null, drop: false, missing: false });
    expect(readAssigning({ value: undefined, canEdit: false, board, loads: LOADS })).toEqual({ assigning: null, drop: false, missing: false });
  });

  it("drops a stale value quietly: a load of the board assigned since, a cancelled one, an empty value", () => {
    for (const value of ["1", "4", ""]) {
      expect(readAssigning({ value, canEdit: true, board, loads: LOADS }), value).toEqual({ assigning: null, drop: true, missing: false });
    }
  });

  it("an id that names no load of this week's board is missing, not silent (OPS-8): unknown, foreign, garbage alike", () => {
    for (const value of ["00000000-0000-4000-8000-000000000000", "x'; drop"]) {
      expect(readAssigning({ value, canEdit: true, board, loads: LOADS }), value).toEqual({ assigning: null, drop: false, missing: true });
    }
  });

  it("drops it for a member who may only view loads", () => {
    expect(readAssigning({ value: "9", canEdit: false, board, loads: LOADS })).toEqual({ assigning: null, drop: true, missing: false });
    expect(readAssigning({ value: "00000000-0000-4000-8000-000000000000", canEdit: false, board, loads: LOADS })).toEqual({ assigning: null, drop: true, missing: false });
  });
});

describe("unitBlocks (QA ops, OPS-1)", () => {
  it("says why for each driver whose own truck or trailer the server would refuse", () => {
    const drivers = [
      { id: "d1", name: "A", driver_number: "D-1", truck_id: "t1", trailer_id: null },
      { id: "d2", name: "B", driver_number: "D-2", truck_id: "t2", trailer_id: "r1" },
      { id: "d3", name: "C", driver_number: "D-3", truck_id: "t2", trailer_id: null },
    ];
    const trucks = [
      { id: "t1", unit_number: "1031", holder_name: "A", last_drop: null, expired: ["inspection" as const] },
      { id: "t2", unit_number: "1032", holder_name: "B", last_drop: null },
    ];
    const trailers = [{ id: "r1", unit_number: "53-07", holder_name: "B", expired: ["registration" as const] }];
    expect(unitBlocks({ drivers, trucks, trailers })).toEqual({
      d1: "Can't assign: truck 1031 inspection expired",
      d2: "Can't assign: trailer 53-07 registration expired",
    });
  });
});

describe("homeBlocks (colleague point 6): home time on the placed load's own days", () => {
  const TZ_CHI = "America/Chicago";
  const home = (driver_id: string, starts_on: string, ends_on: string) => ({ id: `h-${driver_id}`, driver_id, starts_on, ends_on, note: null });
  // Thu 12/17 06:00 to Fri 12/18 08:00 Chicago.
  const trip = { trip_start: "2026-12-17T12:00:00Z", trip_end: "2026-12-18T14:00:00Z" };

  it("refuses a driver whose period meets a trip day, both ends included; a driver home on other days is offered", () => {
    expect(homeBlocks([home("a", "2026-12-18", "2026-12-20"), home("b", "2026-12-07", "2026-12-08"), home("c", "2026-12-10", "2026-12-17")], trip, TZ_CHI)).toEqual({
      a: "Can't assign: on home time",
      c: "Can't assign: on home time",
    });
  });

  it("counts a delivery at 23:30 Chicago as that Chicago day, not the next UTC day", () => {
    const late = { trip_start: "2026-12-09T14:00:00Z", trip_end: "2026-12-10T05:30:00Z" }; // ends 12/09 23:30 Chicago
    expect(homeBlocks([home("a", "2026-12-10", "2026-12-11")], late, TZ_CHI)).toEqual({});
  });

  it("a load without dates refuses nobody", () => {
    expect(homeBlocks([home("a", "2026-12-01", "2026-12-31")], { trip_start: null, trip_end: null }, TZ_CHI)).toEqual({});
  });
});
