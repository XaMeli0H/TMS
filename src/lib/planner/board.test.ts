import type { LoadStatus, PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import { BOARD_STATUSES, buildBoard, routeText } from "./board";
import { plannerWeek } from "./week";

const TZ = "America/Chicago";
const WEEK = plannerWeek("2026-11-16", "2026-11-18", TZ);
const NOW = new Date("2026-11-18T15:00:00Z");
const H = 3_600_000;
/** Chicago wall time in the week of 11/16 (CST, UTC−6), as ISO. */
const at = (day: number, hour: number) => new Date(Date.parse("2026-11-16T06:00:00Z") + day * 24 * H + hour * H).toISOString();

const driver = (id: string, name: string, over: Partial<PlannerDriverRow> = {}): PlannerDriverRow => ({
  driver_id: id,
  organization_id: "org",
  driver_number: `D-${id}`,
  driver_name: name,
  driver_status: "active",
  truck_id: `t-${id}`,
  truck_unit: `10${id}`,
  driver_cdl_expires_on: null,
  driver_medical_card_expires_on: null,
  ...over,
});

let n = 0;
const load = (over: Partial<PlannerLoadRow> & { trip?: [string | null, string | null] }): PlannerLoadRow => {
  n += 1;
  const { trip, ...rest } = over;
  return {
    id: `l${n}`,
    organization_id: "org",
    co_driver_id: null,
    co_driver_name: null,
    load_number: `2611-${String(n).padStart(5, "0")}`,
    customer_ref: null,
    status: "assigned",
    driver_id: null,
    customer_name: "TQL",
    first_pickup_city: "Chicago",
    first_pickup_state: "IL",
    first_pickup_at: trip?.[0] ?? null,
    first_pickup_end: null,
    first_pickup_tz: TZ,
    last_delivery_city: "Columbus",
    last_delivery_state: "OH",
    last_delivery_at: trip?.[1] ?? null,
    last_delivery_end: null,
    trip_start: trip?.[0] ?? null,
    trip_end: trip?.[1] ?? null,
    ...rest,
  };
};

const board = (drivers: PlannerDriverRow[], loads: PlannerLoadRow[]) => buildBoard({ drivers, loads, boundaries: WEEK.boundaries, tz: TZ, now: NOW });

describe("routeText", () => {
  it("reads first pickup to last delivery, a dash for a missing place", () => {
    expect(routeText(load({}))).toBe("Chicago, IL → Columbus, OH");
    expect(routeText(load({ last_delivery_city: null, last_delivery_state: null }))).toBe("Chicago, IL → —");
  });
});

describe("buildBoard", () => {
  it("lists every driver by name, the free ones too, with the counts", () => {
    const b = board([driver("2", "Rosa Jimenez"), driver("1", "Angela Ruiz", { truck_unit: null }), driver("3", "Curtis Pell")], [load({ driver_id: "1", trip: [at(1, 8), at(2, 14)] })]);
    expect(b.rows.map((r) => [r.name, r.truckUnit, r.free, r.lanes])).toEqual([
      ["Angela Ruiz", null, false, 1],
      ["Curtis Pell", "103", true, 1],
      ["Rosa Jimenez", "102", true, 1],
    ]);
    expect(b.counts).toEqual({ drivers: 3, free: 2, unassigned: 0 });
  });

  it("company rules: a driver the server would refuse today says why; an expiry today or later, or none, does not", () => {
    // Today is Nov 18 in Chicago.
    const b = board(
      [
        driver("1", "A Pre", { driver_status: "pre_hire" }),
        driver("2", "B Cdl", { driver_cdl_expires_on: "2026-11-17" }),
        driver("3", "C Med", { driver_medical_card_expires_on: "2026-11-01" }),
        driver("4", "D Ok", { driver_cdl_expires_on: "2026-11-18", driver_medical_card_expires_on: null }),
        driver("5", "E Sus", { driver_status: "suspended", driver_cdl_expires_on: "2026-01-01" }),
      ],
      [],
    );
    expect(b.rows.map((r) => [r.name, r.assignBlocked])).toEqual([
      ["A Pre", "Can't assign: not active"],
      ["B Cdl", "Can't assign: CDL expired"],
      ["C Med", "Can't assign: medical card expired"],
      ["D Ok", null],
      ["E Sus", "Can't assign: not active"],
    ]);
  });

  it("draws a bar with its number, route, dates, tone and accessible name", () => {
    const l = load({ driver_id: "1", status: "en_route_to_receiver", trip: [at(0, 6), at(1, 18)] });
    const [bar] = board([driver("1", "Angela Ruiz")], [l]).rows[0].bars;
    expect(bar).toMatchObject({ loadId: l.id, loadNumber: l.load_number, statusLabel: "En route to receiver", tone: "teal", muted: false, from: 0.25, to: 1.75, lane: 0, before: false, after: false });
    expect(bar.route).toBe("Chicago, IL → Columbus, OH");
    expect(bar.dates).toBe("Mon 11/16 6:00 AM – Tue 11/17 6:00 PM");
    expect(bar.label).toBe(`${l.load_number}, Chicago, IL → Columbus, OH, Mon 11/16 6:00 AM – Tue 11/17 6:00 PM, En route to receiver`);
  });

  it("stacks an overlapping pair of one driver on two lanes", () => {
    const a = load({ driver_id: "1", trip: [at(0, 8), at(1, 14)] });
    const b = load({ driver_id: "1", trip: [at(1, 9), at(2, 11)] });
    const c = load({ driver_id: "1", trip: [at(3, 8), at(3, 20)] });
    const row = board([driver("1", "Angela Ruiz")], [c, b, a]).rows[0];
    expect(row.lanes).toBe(2);
    expect(row.bars.map((x) => [x.loadId, x.lane])).toEqual([
      [a.id, 0],
      [b.id, 1],
      [c.id, 0],
    ]);
  });

  it("clips a load across the week's end and says it goes on", () => {
    const l = load({ driver_id: "1", trip: [at(6, 10), at(7, 12)] });
    const [bar] = board([driver("1", "Angela Ruiz")], [l]).rows[0].bars;
    expect(bar).toMatchObject({ from: 6 + 10 / 24, to: 7, after: true, before: false });
    expect(bar.label).toMatch(/, continues into the next week$/);
    const earlier = load({ driver_id: "1", trip: [at(-1, 10), at(0, 12)] });
    expect(board([driver("1", "A")], [earlier]).rows[0].bars[0].label).toMatch(/, continues from the week before$/);
  });

  it("shows delivered loads muted and leaves out what is not the driver's work this week", () => {
    const done = load({ driver_id: "1", status: "delivered", trip: [at(0, 6), at(0, 20)] });
    const other = load({ driver_id: "9", trip: [at(1, 6), at(1, 20)] }); // a driver who is not listed (terminated since)
    const past = load({ driver_id: "1", trip: [at(-4, 6), at(-3, 20)] }); // off the week
    const odd = load({ driver_id: "1", status: "booked", trip: [at(1, 6), at(1, 20)] }); // booked never has a driver; not drawn if it did
    const b = board([driver("1", "Angela Ruiz")], [done, other, past, odd]);
    expect(b.rows[0].bars.map((x) => [x.loadId, x.muted, x.tone])).toEqual([[done.id, true, "ok"]]);
    expect(b.rows).toHaveLength(1);
  });

  it("draws every status from assigned through delivered", () => {
    const loads = BOARD_STATUSES.map((status: LoadStatus, k) => load({ driver_id: "1", status, trip: [at(k, 1), at(k, 5)] }));
    expect(board([driver("1", "A")], loads).rows[0].bars.map((x) => x.status)).toEqual([...BOARD_STATUSES]);
  });

  it("puts a driver's load without dates in the row's No dates list; the row is not free", () => {
    const l = load({ driver_id: "1", trip: [null, null] });
    const row = board([driver("1", "Angela Ruiz")], [l]).rows[0];
    expect(row.bars).toEqual([]);
    expect(row.undated).toEqual([{ loadId: l.id, loadNumber: l.load_number, label: `${l.load_number}, Chicago, IL → Columbus, OH, no dates, Assigned` }]);
    expect(row.free).toBe(false);
  });

  it("lists unassigned booked loads on the week and without dates, by first pickup, undated last", () => {
    const later = load({ status: "booked", trip: [at(4, 8), at(5, 8)], first_pickup_end: at(4, 12), customer_name: "RXO" });
    const sooner = load({ status: "booked", trip: [at(1, 7), at(2, 8)] });
    const undated = load({ status: "booked", trip: [null, null] });
    const nextWeek = load({ status: "booked", trip: [at(8, 7), at(9, 8)] });
    const b = board([], [undated, later, nextWeek, sooner]);
    expect(b.unassigned.map((u) => u.loadId)).toEqual([sooner.id, later.id, undated.id]);
    expect(b.unassigned[1]).toMatchObject({ customer: "RXO", statusLabel: "Booked", tone: "idle", pickup: "Fri 11/20 8:00 AM–12:00 PM", route: "Chicago, IL → Columbus, OH" });
    expect(b.unassigned[1].label).toBe(`${later.load_number}, Chicago, IL → Columbus, OH, pickup Fri 11/20 8:00 AM–12:00 PM, RXO, Booked`);
    expect(b.unassigned[2]).toMatchObject({ pickup: null });
    expect(b.unassigned[2].label).toContain(", no dates, ");
    expect(b.counts.unassigned).toBe(3);
  });

  it("shows the pickup window in the pickup place's zone", () => {
    const l = load({ status: "booked", trip: [at(1, 7), at(2, 8)], first_pickup_tz: "America/New_York" });
    expect(board([], [l]).unassigned[0].pickup).toBe("Tue 11/17 8:00 AM");
    expect(board([], [{ ...l, first_pickup_fcfs: true }]).unassigned[0].pickup).toBe("FCFS Tue 11/17 8:00 AM");
  });
});

describe("buildBoard, team loads and row details (dispatchers Task 7)", () => {
  it("puts a team load on both drivers' rows", () => {
    const b = board([driver("1", "Ann Lee"), driver("2", "Bo Ortiz")], [load({ driver_id: "1", co_driver_id: "2", trip: [at(1, 8), at(2, 14)] })]);
    expect(b.rows.map((r) => r.bars.map((x) => x.loadNumber))).toEqual([[b.rows[0].bars[0].loadNumber], [b.rows[0].bars[0].loadNumber]]);
    expect(b.rows.every((r) => !r.free)).toBe(true);
  });

  it("puts an undated team load in both drivers' No dates", () => {
    const b = board([driver("1", "Ann Lee"), driver("2", "Bo Ortiz")], [load({ driver_id: "1", co_driver_id: "2" })]);
    expect(b.rows.map((r) => r.undated.length)).toEqual([1, 1]);
  });

  it("reads the row details: co-driver, trailer with its type, dispatcher and next availability", () => {
    const b = board(
      [
        driver("1", "Ann Lee", {
          dispatcher_member_id: "m1",
          dispatcher_name: "Lee Park",
          co_seat_driver_name: "Bo Ortiz",
          trailer_id: "r1",
          trailer_unit: "5301",
          equipment_type: "reefer",
          next_available_city: "Dallas",
          next_available_state: "TX",
          next_available_at: "2026-12-03T20:00:00Z",
        } as Partial<PlannerDriverRow>),
        driver("2", "Bo Ortiz", { next_available_city: "Tulsa", next_available_state: "OK", next_available_at: "2026-11-18T14:00:00Z" } as Partial<PlannerDriverRow>),
      ],
      [],
    );
    expect(b.rows[0]).toMatchObject({ coDriverName: "Bo Ortiz", trailerUnit: "5301", equipment: "Reefer", dispatcherName: "Lee Park", available: "Available Dallas, TX · Thu 12/3 2:00 PM" });
    // At or before now: no time.
    expect(b.rows[1]).toMatchObject({ coDriverName: null, trailerUnit: null, equipment: null, dispatcherName: null, available: "Available now · Tulsa, OK" });
  });
});

describe("buildBoard: home time and driver status (colleague point 6)", () => {
  const home = (driver_id: string, starts_on: string, ends_on: string) => ({ id: `h-${driver_id}-${starts_on}`, driver_id, starts_on, ends_on, note: null });
  const state = (driver_id: string, over: Record<string, unknown> = {}) => ({
    driver_id, truck_id: null, truck_status: null, truck_in_repair: false, current_load_id: null, current_load_status: null,
    last_delivered_at: null, home_starts_on: null, home_ends_on: null, location_label: null, located_at: null, ...over,
  });

  it("places a home bar on its days, Wednesday to Friday", () => {
    const b = buildBoard({ drivers: [driver("1", "Ann")], loads: [], homes: [home("1", "2026-11-18", "2026-11-20")], boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    expect(b.rows[0].homeBars).toEqual([
      { id: "h-1-2026-11-18", startsOn: "2026-11-18", endsOn: "2026-11-20", note: null, from: 2, to: 5, before: false, after: false, label: "Home time 11/18–11/20", conflict: false },
    ]);
  });

  it("clips a period beyond the week and leaves out one outside it", () => {
    const b = buildBoard({ drivers: [driver("1", "Ann")], loads: [], homes: [home("1", "2026-11-13", "2026-11-16"), home("1", "2026-11-24", "2026-11-25")], boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    expect(b.rows[0].homeBars).toHaveLength(1);
    expect(b.rows[0].homeBars[0]).toMatchObject({ from: 0, to: 1, before: true, after: false });
  });

  it("marks a load on home days and the period as conflicts", () => {
    const l = load({ driver_id: "1", trip: [at(1, 8), at(2, 14)] });
    const b = buildBoard({ drivers: [driver("1", "Ann")], loads: [l], homes: [home("1", "2026-11-18", "2026-11-20")], boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    expect(b.rows[0].bars[0].conflict).toBe(true);
    expect(b.rows[0].bars[0].label).toMatch(/, conflicts with home time$/);
    expect(b.rows[0].homeBars[0].conflict).toBe(true);
    expect(b.rows[0].homeBars[0].label).toBe("Home time 11/18–11/20, conflicts with a load");
  });

  it("a load the day before is no conflict", () => {
    const l = load({ driver_id: "1", trip: [at(0, 8), at(1, 14)] });
    const b = buildBoard({ drivers: [driver("1", "Ann")], loads: [l], homes: [home("1", "2026-11-18", "2026-11-20")], boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    expect(b.rows[0].bars[0].conflict).toBe(false);
    expect(b.rows[0].homeBars[0].conflict).toBe(false);
  });

  it("reads the row's status and location from its state; home today is a status, not a refusal (the load's own days decide)", () => {
    const b = buildBoard({
      drivers: [driver("1", "Ann"), driver("2", "Bob")],
      loads: [],
      states: [state("1", { home_starts_on: "2026-11-18", home_ends_on: "2026-11-19" }), state("2", { current_load_status: "loaded", location_label: "Joliet, IL", located_at: "2026-11-18T14:48:00Z" })],
      boundaries: WEEK.boundaries, tz: TZ, now: NOW,
    });
    expect(b.rows[0]).toMatchObject({ status: "home_time", statusLabel: "Home time", statusTone: "idle", location: "No location", assignBlocked: null });
    expect(b.rows[1]).toMatchObject({ status: "loaded", statusLabel: "Loaded", statusTone: "orange", location: "Joliet, IL · 12 min", assignBlocked: null });
  });

  it("a truck in repair is Out of service and only warns (decisions 11, 481): Assign here stays, with the warning", () => {
    const b = buildBoard({ drivers: [driver("1", "Ann"), driver("2", "Bob")], loads: [], states: [state("1", { truck_id: "t1", truck_in_repair: true }), state("2")], boundaries: WEEK.boundaries, tz: TZ, now: NOW });
    expect(b.rows[0]).toMatchObject({ status: "out_of_service", assignBlocked: null, assignWarning: "Truck in repair" });
    expect(b.rows[1]).toMatchObject({ assignWarning: null });
  });

  it("a driver without a state row is available with no location", () => {
    const b = board([driver("1", "Ann")], []);
    expect(b.rows[0]).toMatchObject({ status: "available", statusLabel: "Available", location: "No location", homeBars: [] });
  });
});
