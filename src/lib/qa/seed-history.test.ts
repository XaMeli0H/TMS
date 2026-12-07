// The demo history (scripts/seed-data/history.ts): twelve weeks of delivered
// loads the app itself could have produced, planned with the room's other
// loads exactly as the seed step plans them (loadsForRoom, planRoom), on any
// weekday and at any hour the seed runs: each passes the dialog's
// validation, replays through the status machine, lies before now, hauls
// with the units the driver held, never two trips of a driver or a truck at
// once; the weekly charts of Reports › Stats get a bar in each of their 12
// weeks with believable money (revenue per truck, rate per mile, empty miles,
// fuel against revenue); billing as the invoicing rules want it.
import { DEMO_ACCOUNTS } from "../../../scripts/seed-data/foundation";
import { EXPENSES_BY_ROOM } from "../../../scripts/seed-data/expenses";
import { DEMO_HISTORY_RUNS, DEMO_WINDOWS, HISTORY_FIRST_DAY, HISTORY_LOADS, HISTORY_WEEKS } from "../../../scripts/seed-data/history";
import { LIVE_LOADS } from "../../../scripts/seed-data/live";
import { DEMO_LOADS, OTHER_ROOM_LOADS, planRoom, type PlannedLoad, type SeedFleet } from "../../../scripts/seed-data/loads";
import { addDays, assignmentPeriods, hookPeriods, DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA, type SeedMasterData } from "../../../scripts/seed-data/master-data";
import { plannerLoads } from "../../../scripts/seed-data/planner";
import { loadsForRoom, LOADS_BY_ROOM } from "../../../scripts/seed-steps/loads";
import { todayIn, zonedTimeToUtc } from "@/lib/format/datetime";
import { ACTIVE_STATUSES } from "@/lib/loads/model";
import { validateLoadInput } from "@/lib/loads/validate";
import { timezoneForState } from "@/lib/places/timezone";
import { parseStatsState, resolveWeeks } from "@/lib/reports/stats";

const TZ = "America/Chicago";
const DAY = 86_400_000;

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

const history = HISTORY_LOADS.demo;
const historyRefs = new Set(history.map((l) => l.ref));
const otherRefs = new Set(HISTORY_LOADS.other.map((l) => l.ref));
const cents = (dollars: string) => Math.round(Number(dollars.replace(/,/g, "")) * 100);
const sundayOf = (day: string) => addDays(day, -new Date(`${day}T12:00:00Z`).getUTCDay());

describe("the demo history: its data", () => {
  it("is twelve weeks of delivered loads, most invoiced, a realistic share paid, three in Ready to bill", () => {
    expect(HISTORY_WEEKS).toBe(12);
    expect(history.length).toBeGreaterThan(150);
    expect(history.every((l) => l.target === "delivered")).toBe(true);
    const billing = (b: string) => history.filter((l) => l.billing === b).length;
    expect(billing("ready_to_bill")).toBe(3);
    expect(billing("billed") + billing("paid") + 3).toBe(history.length);
    expect(billing("paid") / history.length).toBeGreaterThan(0.45);
    expect(billing("billed") / history.length).toBeGreaterThan(0.25);
    expect(Math.min(...history.map((l) => l.stops[0].day))).toBe(HISTORY_FIRST_DAY);
    expect(Math.max(...history.map((l) => l.stops.at(-1)!.day))).toBeLessThanOrEqual(-3);
  });

  it("mixes brokers, load types, dispatchers, fuel surcharges, detention, lumpers and a few late deliveries", () => {
    expect(new Set(history.map((l) => l.customer)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(history.map((l) => l.type))).toEqual(new Set(["spot", "contract", "dedicated"]));
    expect(new Set(history.map((l) => l.dispatcher))).toEqual(new Set(["dispatch@demo.tms.local", "owner@demo.tms.local"]));
    const kinds = (k: string) => history.filter((l) => l.charges.some((c) => c.kind === k)).length;
    expect(kinds("fuel_surcharge") / history.length).toBeGreaterThan(0.5);
    expect(kinds("detention")).toBeGreaterThanOrEqual(5);
    expect(kinds("lumper")).toBeGreaterThanOrEqual(2);
    const late = history.filter((l) => l.stops.some((s) => s.arriveLateMin !== undefined)).length;
    expect(late).toBeGreaterThanOrEqual(5);
    expect(late / history.length).toBeLessThan(0.12);
  });

  it("books only customers and places a dispatcher could pick, with dispatchers of the room", () => {
    for (const [loads, data, room] of [[history, DEMO_MASTER_DATA, "demo"], [HISTORY_LOADS.other, OTHER_ROOM_MASTER_DATA, "other"]] as const) {
      for (const l of loads) {
        expect(data.customers.find((c) => c.name === l.customer)?.status, `${l.ref} customer`).toBe("active");
        for (const s of l.stops) {
          const p = data.places.find((x) => x.name === s.place);
          expect(p, `${l.ref} place ${s.place}`).toBeDefined();
          expect(p!.is_banned, `${l.ref} place ${s.place} is banned`).not.toBe("on");
        }
        expect(DEMO_ACCOUNTS.find((a) => a.email === l.dispatcher)?.membership?.room, l.ref).toBe(room);
      }
    }
  });

  it("has references no other seeded load uses, none inside another (a search for one finds one load)", () => {
    const all = [...DEMO_LOADS, ...OTHER_ROOM_LOADS, ...history, ...HISTORY_LOADS.other, ...plannerLoads("2026-11-16"), ...LIVE_LOADS].map((l) => l.ref);
    expect(new Set(all).size).toBe(all.length);
    for (const a of all) {
      expect(a.includes("E2E"), a).toBe(false);
      for (const b of all) if (a !== b) expect(b.includes(a), `${b} contains ${a}`).toBe(false);
    }
  });

  it("is written with the room's other loads (the seed step's data), in the other room only its own", () => {
    expect(LOADS_BY_ROOM.demo.map((l) => l.ref)).toEqual([...DEMO_LOADS, ...history].map((l) => l.ref));
    expect(LOADS_BY_ROOM.other.map((l) => l.ref)).toEqual([...OTHER_ROOM_LOADS, ...HISTORY_LOADS.other].map((l) => l.ref));
    expect(HISTORY_LOADS.other).toHaveLength(5);
    expect(HISTORY_LOADS.other.every((l) => l.customer === "Kestrel Lane Brokerage" && l.driver === "D-101")).toBe(true);
    expect([...otherRefs].some((r) => historyRefs.has(r))).toBe(false);
  });

  it("keeps away from the drivers the live demo, the e2e and the Planner need", () => {
    const drivers = new Set(history.map((l) => l.driver));
    for (const d of ["D-110", "D-111", "D-113", "D-114", "D-115", "D-116"]) expect(drivers.has(d), d).toBe(false);
    // Every window lies before the driver's loads of this week, and the history ends before today.
    for (const w of DEMO_WINDOWS) expect(w.to).toBeLessThanOrEqual(-3);
  });
});

describe.each(MOMENTS)("the demo history planned on $today at $now", ({ today, now }) => {
  const demo = planRoom(loadsForRoom("demo", today), today, TZ, now, fleetOf(DEMO_MASTER_DATA, now));
  const other = planRoom(loadsForRoom("other", today), today, TZ, now, fleetOf(OTHER_ROOM_MASTER_DATA, now));
  const mine = demo.filter((p) => historyRefs.has(p.ref));
  const nowMs = now.getTime();

  it("plans every history load: the dialog's validation, delivered through the machine, before now, within the twelve weeks", () => {
    expect(mine).toHaveLength(history.length);
    for (const p of [...mine, ...other.filter((x) => otherRefs.has(x.ref))]) {
      expect(validateLoadInput(p.input), p.ref).toEqual({});
      expect(p.status).toBe("delivered");
      expect(p.deliveredAt).toBe(p.stops.at(-1)!.departedAt);
      expect(p.truck, p.ref).not.toBeNull();
      const occurred = p.events.map((e) => Date.parse(e.occurredAt));
      for (let i = 1; i < occurred.length; i++) expect(occurred[i], `${p.ref} order`).toBeGreaterThan(occurred[i - 1]);
      for (const e of p.events) {
        expect(e.recordedAt).toBe(e.occurredAt);
        expect(Date.parse(e.occurredAt), `${p.ref} ${e.label} in the future`).toBeLessThanOrEqual(nowMs);
        expect(Date.parse(e.occurredAt), `${p.ref} ${e.label} too old`).toBeGreaterThan(nowMs - (HISTORY_WEEKS * 7 + 10) * DAY);
      }
      // Billing: the invoice the morning after delivery, the payment after it, both before now.
      const billing = p.events.filter((e) => e.field === "billing_status").map((e) => e.to);
      expect(billing).toEqual(p.billing === "ready_to_bill" ? ["ready_to_bill"] : p.billing === "billed" ? ["ready_to_bill", "billed"] : ["ready_to_bill", "billed", "paid"]);
    }
  });

  it("hauls with nobody twice at once, on the units the drivers held, and with nobody after they left", () => {
    const trips = demo
      .filter((p) => p.driver !== null && p.events.length > 1)
      .map((p) => {
        const from = Date.parse((p.events.find((e) => e.to === "en_route_to_shipper") ?? p.events[1]).occurredAt);
        const last = p.events.filter((e) => e.field === "status").at(-1)!;
        const to = ACTIVE_STATUSES.includes(p.status) ? nowMs : Date.parse(last.occurredAt);
        return { ref: p.ref, driver: p.driver!, truck: p.truck!, from, to };
      });
    for (const a of trips) {
      if (!historyRefs.has(a.ref)) continue;
      for (const b of trips) {
        if (a === b || (a.driver !== b.driver && a.truck !== b.truck)) continue;
        expect(a.to < b.from || b.to < a.from, `${a.ref} and ${b.ref} overlap`).toBe(true);
      }
      const off = DEMO_MASTER_DATA.drivers.find((d) => d.fields.driver_number === a.driver)!.fields.terminated_on;
      if (off !== undefined) expect(a.to, `${a.ref} after ${a.driver} left`).toBeLessThan(Date.parse(zonedTimeToUtc(`${addDays(today, off)}T00:00`, TZ)!));
    }
    for (const p of mine) expect(p.truck, p.ref).toBe(DEMO_HISTORY_RUNS.find((r) => r.driver === p.driver && r.pickupDay === history.find((l) => l.ref === p.ref)!.stops[0].day)!.truck);
  });

  it("pulls the trailer hooked to the truck over the whole trip: 1033 had 27731 until 31 days ago, then 27723; 1041 had none", () => {
    // The trip as the planner reads the units: from the first step after booking to the delivery.
    const from = (p: (typeof demo)[number]) => Date.parse(p.events[1].occurredAt);
    const to = (p: (typeof demo)[number]) => Date.parse(p.deliveredAt ?? p.events.at(-1)!.occurredAt);
    const done = demo.filter((p) => p.status === "delivered");
    const before = done.filter((p) => p.truck === "1033" && to(p) <= nowMs - 31 * DAY);
    const after = done.filter((p) => p.truck === "1033" && from(p) >= nowMs - 30 * DAY);
    const on1041 = done.filter((p) => p.truck === "1041");
    expect([before.length > 0, after.length > 0, on1041.length > 0], "each case has loads").toEqual([true, true, true]);
    for (const p of before) expect(p.trailer, p.ref).toBe("27731");
    for (const p of after) expect(p.trailer, p.ref).toBe("27723");
    for (const p of on1041) expect(p.trailer, p.ref).toBeNull();
  });

  it("books the other room's first load on the demo room's first booking day (equal first load numbers)", () => {
    const first = (ps: PlannedLoad[]) => todayIn(TZ, new Date(Math.min(...ps.map((p) => Date.parse(p.createdAt)))));
    expect(first(other)).toBe(first(demo));
  });

  it("gives each of the 12 weekly bars delivered loads at a believable rate, empty share and revenue per truck", () => {
    const { weeks } = resolveWeeks(parseStatsState({}), today);
    expect(weeks).toHaveLength(12);
    type Week = { loads: number; revenue: number; loaded: number; empty: number; emptyBase: number; trucks: Map<string, number> };
    const byWeek = new Map<string, Week>(weeks.map((w) => [w, { loads: 0, revenue: 0, loaded: 0, empty: 0, emptyBase: 0, trucks: new Map() }]));
    for (const p of demo) {
      if (p.status !== "delivered") continue;
      const w = byWeek.get(sundayOf(todayIn(TZ, new Date(p.deliveredAt!))));
      if (!w) continue;
      const revenue = p.charges.reduce((a, c) => a + c.cents, 0);
      w.loads++;
      w.revenue += revenue;
      w.loaded += p.loadedMi!;
      if (p.emptyMi !== null) {
        w.empty += p.emptyMi;
        w.emptyBase += p.loadedMi!;
      }
      w.trucks.set(p.truck!, (w.trucks.get(p.truck!) ?? 0) + revenue);
    }
    // This week may have only begun: the eleven weeks before it are whole.
    for (const w of weeks.slice(0, -1)) {
      const x = byWeek.get(w)!;
      expect(x.loads, `week of ${w}`).toBeGreaterThanOrEqual(10);
      const perMile = x.revenue / 100 / x.loaded;
      expect(perMile, `week of ${w}: $ per loaded mile`).toBeGreaterThanOrEqual(2.2);
      expect(perMile, `week of ${w}: $ per loaded mile`).toBeLessThanOrEqual(3.6);
      const empty = x.empty / (x.empty + x.emptyBase);
      expect(empty, `week of ${w}: empty share`).toBeGreaterThanOrEqual(0.06);
      expect(empty, `week of ${w}: empty share`).toBeLessThanOrEqual(0.2);
      // Revenue per truck that delivered that week: the middle of the fleet between $4,000 and $7,500 (a
      // little less in the week before this one, where the history makes room for this week's loads).
      const perTruck = [...x.trucks.values()].sort((a, b) => a - b);
      const median = perTruck[Math.floor(perTruck.length / 2)] / 100;
      expect(median, `week of ${w}: median revenue per truck`).toBeGreaterThanOrEqual(w >= addDays(sundayOf(today), -14) ? 3_300 : 4_000);
      expect(median, `week of ${w}: median revenue per truck`).toBeLessThanOrEqual(7_500);
    }
    expect(byWeek.get(weeks[0])!.loads).toBeGreaterThan(0);
  });

  it("buys fuel for about a quarter to two fifths of each week's revenue, so the fuel-adjusted rate stays positive", () => {
    const { weeks } = resolveWeeks(parseStatsState({}), today);
    const revenue = new Map<string, number>();
    const loaded = new Map<string, number>();
    for (const p of demo) {
      if (p.status !== "delivered") continue;
      const w = sundayOf(todayIn(TZ, new Date(p.deliveredAt!)));
      revenue.set(w, (revenue.get(w) ?? 0) + p.charges.reduce((a, c) => a + c.cents, 0));
      loaded.set(w, (loaded.get(w) ?? 0) + p.loadedMi!);
    }
    const fuel = new Map<string, number>();
    for (const e of EXPENSES_BY_ROOM.demo) {
      if (e.kind !== "fuel") continue;
      const w = sundayOf(addDays(today, -e.daysAgo));
      fuel.set(w, (fuel.get(w) ?? 0) + cents(e.dollars));
    }
    for (const w of weeks.slice(0, -1)) {
      const share = (fuel.get(w) ?? 0) / revenue.get(w)!;
      expect(share, `week of ${w}: fuel against revenue`).toBeGreaterThanOrEqual(0.15);
      expect(share, `week of ${w}: fuel against revenue`).toBeLessThanOrEqual(0.4);
      const adjusted = (revenue.get(w)! - (fuel.get(w) ?? 0)) / 100 / loaded.get(w)!;
      expect(adjusted, `week of ${w}: fuel-adjusted $ per loaded mile`).toBeGreaterThanOrEqual(1.4);
      expect(adjusted, `week of ${w}: fuel-adjusted $ per loaded mile`).toBeLessThanOrEqual(2.6);
    }
  });
});

describe("the trucks over the whole history", () => {
  it("earn more than their fuel, tolls and repairs: fuel about a quarter to two fifths of revenue", () => {
    const today = "2026-11-16";
    const now = new Date(zonedTimeToUtc(`${today}T12:00`, TZ)!);
    const plans = planRoom(loadsForRoom("demo", today), today, TZ, now, fleetOf(DEMO_MASTER_DATA, now));
    const revenue = new Map<string, number>();
    for (const p of plans) if (p.status === "delivered") revenue.set(p.truck!, (revenue.get(p.truck!) ?? 0) + p.charges.reduce((a, c) => a + c.cents, 0));
    const costs = new Map<string, { fuel: number; toll: number }>();
    for (const e of EXPENSES_BY_ROOM.demo) {
      const c = costs.get(e.truck) ?? { fuel: 0, toll: 0 };
      if (e.kind === "fuel") c.fuel += cents(e.dollars);
      if (e.kind === "toll") c.toll += cents(e.dollars);
      costs.set(e.truck, c);
    }
    for (const [truck, c] of costs) {
      const r = revenue.get(truck) ?? 0;
      expect(r, `truck ${truck} bought fuel without revenue`).toBeGreaterThan(0);
      expect(c.fuel / r, `truck ${truck}: fuel against revenue`).toBeGreaterThanOrEqual(0.2);
      expect(c.fuel / r, `truck ${truck}: fuel against revenue`).toBeLessThanOrEqual(0.4);
      expect(c.toll / r, `truck ${truck}: tolls against revenue`).toBeLessThan(0.02);
    }
  });
});

describe("the team load (dispatchers, 2026-11-30)", () => {
  it("is one delivered run of D-101 with D-120 as co-driver, inside D-120's co seat of 1031 and a past week", () => {
    const team = LOADS_BY_ROOM.demo.filter((l) => l.coDriver);
    expect(team.map((l) => [l.driver, l.coDriver, l.target])).toEqual([["D-101", "D-120", "delivered"]]);
    const seat = DEMO_MASTER_DATA.assignments.find((a) => a.driverNumber === "D-120" && a.seat === "co")!;
    expect(seat.unitNumber).toBe("1031");
    // Picked up after the co seat began, delivered more than a week ago (a settled payroll week).
    expect(team[0].stops[0].day).toBeGreaterThan(-seat.startedDaysAgo);
    expect(team[0].stops.at(-1)!.day).toBeLessThan(-7);
    expect(LOADS_BY_ROOM.other.some((l) => l.coDriver)).toBe(false);
  });
});
