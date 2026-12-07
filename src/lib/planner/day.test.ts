import type { PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import { buildBoard } from "./board";
import { dayAgenda, dayOfInstant, freeOnDay, onDay, plannerDay, plannerView } from "./day";
import { plannerWeek } from "./week";

const TZ = "America/Chicago";
const WEEK = plannerWeek("2026-11-16", "2026-11-18", TZ);
const NOW = new Date("2026-11-18T15:00:00Z");
const H = 3_600_000;
/** Chicago wall time in the week of 11/16 (CST, UTC−6), in ms. */
const ms = (day: number, hour: number) => Date.parse("2026-11-16T06:00:00Z") + day * 24 * H + hour * H;
const iso = (day: number, hour: number) => new Date(ms(day, hour)).toISOString();

const driver = (id: string, name: string): PlannerDriverRow => ({
  driver_id: id,
  organization_id: "org",
  driver_number: `D-${id}`,
  driver_name: name,
  driver_status: "active",
  truck_id: `t-${id}`,
  truck_unit: `10${id}`,
  driver_cdl_expires_on: null,
  driver_medical_card_expires_on: null,
});
const load = (id: string, driverId: string | null, trip: [string | null, string | null], status: PlannerLoadRow["status"] = "assigned"): PlannerLoadRow => ({
  id,
  organization_id: "org",
  co_driver_id: null,
  co_driver_name: null,
  load_number: `2611-0000${id}`,
  customer_ref: null,
  status,
  driver_id: driverId,
  customer_name: "TQL",
  first_pickup_city: "Chicago",
  first_pickup_state: "IL",
  first_pickup_at: trip[0],
  first_pickup_end: null,
  first_pickup_tz: TZ,
  last_delivery_city: "Columbus",
  last_delivery_state: "OH",
  last_delivery_at: trip[1],
  last_delivery_end: null,
  trip_start: trip[0],
  trip_end: trip[1],
});

describe("the phone's day view of the planner", () => {
  it("reads the view from the URL; the day view is the default", () => {
    expect(plannerView(undefined)).toBe("day");
    expect(plannerView("week")).toBe("week");
    expect(plannerView("unassigned")).toBe("unassigned");
    expect(plannerView("matrix")).toBe("day");
  });

  it("chooses the day: the URL's when it is in the week, else the fallback, else today, else Monday", () => {
    expect(plannerDay("2026-11-20", WEEK)).toBe(4);
    expect(plannerDay("2026-11-27", WEEK)).toBe(2);
    expect(plannerDay(undefined, WEEK)).toBe(2);
    expect(plannerDay(undefined, WEEK, 5)).toBe(5);
    expect(plannerDay("2026-11-17", WEEK, 5)).toBe(1);
    const next = plannerWeek("2026-11-23", "2026-11-18", TZ);
    expect(plannerDay(undefined, next)).toBe(0);
  });

  it("places an instant on its day of the week, null outside it", () => {
    expect(dayOfInstant(ms(0, 0), WEEK.boundaries)).toBe(0);
    expect(dayOfInstant(ms(3, 23.5), WEEK.boundaries)).toBe(3);
    expect(dayOfInstant(ms(6, 23.9), WEEK.boundaries)).toBe(6);
    expect(dayOfInstant(ms(7, 0), WEEK.boundaries)).toBeNull();
    expect(dayOfInstant(ms(-1, 12), WEEK.boundaries)).toBeNull();
  });

  it("puts a trip on every day it touches; touching midnight is not the next day; a point is its own day", () => {
    const b = WEEK.boundaries;
    const trip = { start: ms(0, 22), end: ms(2, 0) };
    expect([0, 1, 2, 3].map((i) => onDay(trip, i, b))).toEqual([true, true, false, false]);
    const point = { start: ms(4, 23), end: ms(4, 23) };
    expect([3, 4, 5].map((i) => onDay(point, i, b))).toEqual([false, true, false]);
  });

  it("lists every driver with that day's loads, undated loads on every day, and who is free", () => {
    const drivers = [driver("1", "Angela Ruiz"), driver("2", "Curtis Pell"), driver("3", "Dmitri Volkov")];
    const loads = [
      load("1", "1", [iso(0, 8), iso(1, 14)]),
      // A short trip late on Monday: drawn widened on the board, but it is a Monday trip only.
      load("2", "1", [iso(0, 22), iso(0, 23)]),
      load("3", "2", [iso(3, 6), iso(4, 8)]),
      load("4", "3", [null, null]),
    ];
    const board = buildBoard({ drivers, loads, boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    const monday = dayAgenda(board, 0, WEEK.boundaries);
    expect(monday.map((d) => [d.row.name, d.bars.map((x) => x.loadId), d.undated.map((c) => c.loadId), d.free])).toEqual([
      ["Angela Ruiz", ["1", "2"], [], false],
      ["Curtis Pell", [], [], true],
      ["Dmitri Volkov", [], ["4"], false],
    ]);
    const tuesday = dayAgenda(board, 1, WEEK.boundaries);
    expect(tuesday[0].bars.map((x) => x.loadId)).toEqual(["1"]);
    expect(freeOnDay(tuesday)).toBe(1);
    expect(dayAgenda(board, 4, WEEK.boundaries)[1].bars.map((x) => x.loadId)).toEqual(["3"]);
  });
});

describe("the day view and home time (colleague point 6)", () => {
  it("names the home period on its days; a driver at home is not free", () => {
    const board = buildBoard({
      drivers: [driver("1", "Angela Ruiz")],
      loads: [],
      homes: [{ id: "h1", driver_id: "1", starts_on: "2026-11-17", ends_on: "2026-11-18", note: null }],
      boundaries: WEEK.boundaries,
      tz: TZ,
      now: NOW,
    });
    expect(dayAgenda(board, 0, WEEK.boundaries)[0]).toMatchObject({ home: null, free: true });
    expect(dayAgenda(board, 1, WEEK.boundaries)[0]).toMatchObject({ home: { id: "h1", label: "Home time 11/17–11/18" }, free: false });
    expect(dayAgenda(board, 2, WEEK.boundaries)[0].home?.id).toBe("h1");
    expect(dayAgenda(board, 3, WEEK.boundaries)[0].home).toBeNull();
  });
});
