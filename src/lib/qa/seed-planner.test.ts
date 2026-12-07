// The Planner's demo week (scripts/seed-data/planner.ts, Phase 9): loads the
// app itself could have produced, always in the week after the seed's, and
// together they show the board's cases on any weekday the seed runs: an
// overlapping pair on two lanes, a load across the week's end, two loads
// without a driver, drivers with nothing. They are planned with the room's
// other loads exactly as the seed step does (loadsForRoom), and the board is
// built from the plans with the board's own code.
import { HISTORY_LOADS } from "../../../scripts/seed-data/history";
import { DEMO_LOADS, planRoom, type SeedFleet } from "../../../scripts/seed-data/loads";
import { LIVE_LOADS } from "../../../scripts/seed-data/live";
import { assignmentPeriods, hookPeriods, DEMO_MASTER_DATA, type SeedMasterData } from "../../../scripts/seed-data/master-data";
import { daysToNextMonday, plannerHomeTime, plannerLoads } from "../../../scripts/seed-data/planner";
import { loadsForRoom } from "../../../scripts/seed-steps/loads";
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { validateLoadInput } from "@/lib/loads/validate";
import { timezoneForState } from "@/lib/places/timezone";
import { buildBoard } from "@/lib/planner/board";
import { plannerWeek } from "@/lib/planner/week";
import { addDays } from "@/lib/reports/period";
import type { PlannerDriverRow, PlannerLoadRow } from "@/types/database";

const TZ = "America/Chicago";

/** The fleet of a room as its master data describes it, at `now` (as seed-loads.test.ts reads it). */
function fleetOf(data: SeedMasterData, now: Date): SeedFleet {
  const periods = assignmentPeriods(data.assignments, now);
  const hooks = hookPeriods(data.hooks, now);
  return {
    place: (name) => {
      const p = data.places.find((x) => x.name === name);
      return p ? { lat: Number(p.lat), lng: Number(p.lng), timezone: p.timezone || timezoneForState(p.state)! } : null;
    },
    unitsHeld: (driver, from, to) => {
      const truck =
        periods.find((p) => p.driverNumber === driver && p.assetType === "truck" && p.startedAt <= from && (p.endedAt === null || p.endedAt >= to))?.unitNumber ?? null;
      // The trailer is the one hooked to that truck over the whole period.
      const trailer = truck ? (hooks.find((h) => h.truckUnit === truck && h.startedAt <= from && (h.endedAt === null || h.endedAt >= to))?.trailerUnit ?? null) : null;
      return truck ? { truck, trailer } : null;
    },
  };
}

/** Every weekday (2026-11-16 is a Monday) at two hours, and the two nights the clocks change. */
const MOMENTS = [
  ...Array.from({ length: 7 }, (_, k) => addDays("2026-11-16", k)).flatMap((today) => ["00:20", "23:50"].map((hhmm) => ({ today, hhmm }))),
  { today: "2027-03-14", hhmm: "12:00" },
  { today: "2026-11-01", hhmm: "06:30" },
].map(({ today, hhmm }) => ({ today, now: new Date(zonedTimeToUtc(`${today}T${hhmm}`, TZ)!) }));

const REFS = ["PLN-50101", "PLN-50102", "PLN-50103", "PLN-50104", "PLN-50105", "PLN-50106"];

describe("daysToNextMonday", () => {
  it("is 7 on a Monday and 1 on a Sunday", () => {
    expect(Array.from({ length: 7 }, (_, k) => daysToNextMonday(addDays("2026-11-16", k)))).toEqual([7, 6, 5, 4, 3, 2, 1]);
  });
});

describe("the planner's demo loads", () => {
  it("are six new references, apart from every other seeded load, with active customers and known places", () => {
    const loads = plannerLoads("2026-11-15");
    expect(loads.map((l) => l.ref)).toEqual(REFS);
    const others = new Set([...DEMO_LOADS.map((l) => l.ref), ...HISTORY_LOADS.demo.map((l) => l.ref), ...LIVE_LOADS.map((l) => l.ref)]);
    for (const l of loads) {
      expect(others.has(l.ref), l.ref).toBe(false);
      expect(DEMO_MASTER_DATA.customers.find((c) => c.name === l.customer)?.status, l.ref).toBe("active");
      for (const s of l.stops) expect(DEMO_MASTER_DATA.places.find((p) => p.name === s.place), `${l.ref} ${s.place}`).toBeDefined();
    }
  });

  it("leave alone the drivers other checks move or need free", () => {
    const drivers = new Set(plannerLoads("2026-11-15").map((l) => l.driver));
    for (const d of ["D-101", "D-102", "D-104", "D-108", "D-109", "D-110", "D-113", "D-114", "D-115"]) expect(drivers.has(d), d).toBe(false);
  });

  it("are the demo room's loads after its own (and only the demo room's)", () => {
    expect(loadsForRoom("demo", "2026-11-15").map((l) => l.ref)).toEqual([...DEMO_LOADS.map((l) => l.ref), ...HISTORY_LOADS.demo.map((l) => l.ref), ...REFS]);
    expect(loadsForRoom("other", "2026-11-15").some((l) => l.ref.startsWith("PLN-"))).toBe(false);
  });
});

describe.each(MOMENTS)("the planner's week planned on $today at $now", ({ today, now }) => {
  const plans = planRoom(loadsForRoom("demo", today), today, TZ, now, fleetOf(DEMO_MASTER_DATA, now));
  const mine = plans.filter((p) => REFS.includes(p.ref));
  const next = plannerWeek(addDays(today, daysToNextMonday(today)), today, TZ);

  it("passes the dialog's validation, at a realistic rate, with the crew the drivers hold", () => {
    expect(mine).toHaveLength(6);
    for (const p of mine) {
      expect(validateLoadInput(p.input), p.ref).toEqual({});
      const basis = p.charges.filter((c) => c.kind === "linehaul" || c.kind === "fuel_surcharge").reduce((a, c) => a + c.cents, 0);
      const perMile = basis / 100 / p.loadedMi!;
      expect(perMile, p.ref).toBeGreaterThan(1.8);
      expect(perMile, p.ref).toBeLessThan(7);
      if (p.driver) expect(p.truck, p.ref).not.toBeNull();
      expect(p.status).toBe(p.driver ? "assigned" : "booked");
      // Planned only: no stamp, nothing written in the future.
      for (const s of p.stops) expect([s.arrivedAt, s.departedAt]).toEqual([null, null]);
      for (const e of p.events) expect(Date.parse(e.occurredAt)).toBeLessThanOrEqual(now.getTime());
    }
  });

  it("shows on the next week's board: the pair on two lanes, the load across the week's end, two without a driver, drivers with nothing", () => {
    // The rows the views would return for these plans (no stamps: the span is first pickup start → last delivery end, else its start).
    const loads: PlannerLoadRow[] = plans
      .filter((p) => p.status !== "cancelled")
      .map((p) => {
        const first = p.stops[0];
        const last = p.stops.at(-1)!;
        const place = (name: string) => DEMO_MASTER_DATA.places.find((x) => x.name === name)!;
        return {
          id: p.ref,
          organization_id: "demo",
          co_driver_id: null,
          co_driver_name: null,
          load_number: p.ref,
          customer_ref: p.ref,
          status: p.status,
          driver_id: p.driver,
          customer_name: "Customer",
          first_pickup_city: place(first.place).city,
          first_pickup_state: place(first.place).state,
          first_pickup_at: first.start,
          first_pickup_end: first.end,
          first_pickup_tz: TZ,
          last_delivery_city: place(last.place).city,
          last_delivery_state: place(last.place).state,
          last_delivery_at: last.start,
          last_delivery_end: last.end,
          trip_start: first.arrivedAt ?? first.start,
          trip_end: last.departedAt ?? last.end ?? last.start,
        };
      });
    const drivers: PlannerDriverRow[] = DEMO_MASTER_DATA.drivers
      .filter((d) => d.fields.status !== "terminated")
      .map((d) => ({
        driver_id: d.fields.driver_number,
        organization_id: "demo",
        driver_number: d.fields.driver_number,
        driver_name: `${d.fields.first_name} ${d.fields.last_name}`,
        driver_status: d.fields.status as PlannerDriverRow["driver_status"],
        truck_id: null,
        truck_unit: null,
        driver_cdl_expires_on: null,
        driver_medical_card_expires_on: null,
      }));
    const board = buildBoard({ drivers, loads, boundaries: next.boundaries, tz: TZ, now });
    const row = (n: string) => board.rows.find((r) => r.driverNumber === n)!;

    const pair = row("D-103").bars.filter((b) => b.loadId === "PLN-50101" || b.loadId === "PLN-50102");
    expect(pair).toHaveLength(2);
    expect(pair[0].lane).not.toBe(pair[1].lane);
    expect(row("D-103").lanes).toBeGreaterThanOrEqual(2);

    const across = row("D-105").bars.find((b) => b.loadId === "PLN-50103")!;
    expect(across).toMatchObject({ after: true, before: false, to: 7 });
    expect(row("D-106").bars.map((b) => b.loadId)).toContain("PLN-50104");

    expect(board.unassigned.map((u) => u.loadId).filter((id) => id.startsWith("PLN-"))).toEqual(["PLN-50105", "PLN-50106"]);
    for (const n of ["D-107", "D-108", "D-109", "D-110", "D-111"]) expect(row(n).free, n).toBe(true);
    expect(board.counts.free).toBeGreaterThanOrEqual(5);

    // The week after: only the end of the load across the boundary, from the week before.
    const after = buildBoard({ drivers, loads, boundaries: plannerWeek(next.next, today, TZ).boundaries, tz: TZ, now });
    expect(after.rows.find((r) => r.driverNumber === "D-105")!.bars.find((b) => b.loadId === "PLN-50103")).toMatchObject({ before: true, after: false, from: 0 });
  });
});

describe("the planner's demo home time (0051, colleague point 6)", () => {
  const WEEK = ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"];

  it.each(WEEK)("on %s: two of the live demo's drivers, inside next week, never on a day of one of their seeded loads", (today) => {
    const M = daysToNextMonday(today);
    const homes = plannerHomeTime(today);
    expect(homes.map((h) => h.driver)).toEqual(["D-113", "D-114"]);
    for (const h of homes) {
      expect(h.startDay).toBeGreaterThanOrEqual(M);
      expect(h.endDay).toBeLessThanOrEqual(M + 6);
      expect(h.endDay).toBeGreaterThanOrEqual(h.startDay);
      // The live loads (on the road now) deliver within two days; home time starts later.
      expect(h.startDay).toBeGreaterThan(2);
      const theirs = loadsForRoom("demo", today).filter((l) => l.driver === h.driver);
      for (const l of theirs) {
        const days = l.stops.map((x) => x.day);
        expect(Math.max(...days) < h.startDay || Math.min(...days) > h.endDay, `${l.ref} of ${h.driver}`).toBe(true);
      }
    }
  });

  it("D-113 is home on the days of PLN-50105 (no driver yet), so the board refuses them for it", () => {
    const today = "2026-11-18";
    const load = plannerLoads(today).find((l) => l.ref === "PLN-50105")!;
    const d113 = plannerHomeTime(today).find((h) => h.driver === "D-113")!;
    const days = load.stops.map((x) => x.day);
    expect(Math.min(...days)).toBeLessThanOrEqual(d113.endDay);
    expect(Math.max(...days)).toBeGreaterThanOrEqual(d113.startDay);
  });
});
