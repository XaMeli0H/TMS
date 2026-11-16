// The demo truck expenses (scripts/seed-data/expenses.ts, Phase 11) pass the
// same form validation as the screen, name trucks and drivers of their room,
// cover every kind over the twelve weeks of load history, never fall after
// today, follow the trucks' driving (no fuel for a truck that stood still,
// each by the driver who held the truck), and give each fuel purchase a
// believable price per gallon. Fuel against revenue: seed-history.test.ts.
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { demoTruckDays, EXPENSE_WEEKS, EXPENSES_BY_ROOM, expenseFields } from "../../../scripts/seed-data/expenses";
import { addDays } from "@/lib/accounting/dates";
import { pricePerGallonCents } from "@/lib/expenses/calc";
import { parseExpense } from "@/lib/expenses/form";
import { EXPENSE_KINDS } from "@/lib/expenses/model";

const today = "2026-11-18";
const TRUCK = "11111111-1111-4111-8111-111111111111";
const DRIVER = "22222222-2222-4222-8222-222222222222";

describe("demo truck expenses", () => {
  it("pass the form and name trucks and drivers of their room", () => {
    for (const [room, data] of [["demo", DEMO_MASTER_DATA], ["other", OTHER_ROOM_MASTER_DATA]] as const) {
      const trucks = data.trucks.map((t) => t.unit_number);
      const drivers = data.drivers.map((d) => d.fields.driver_number);
      for (const e of EXPENSES_BY_ROOM[room]) {
        expect(trucks).toContain(e.truck);
        if (e.driver !== null) expect(drivers).toContain(e.driver);
        const r = parseExpense(expenseFields(e, addDays(today, -e.daysAgo), TRUCK, e.driver ? DRIVER : null), today);
        expect(r.ok ? null : `${room} ${e.truck} ${e.kind} ${e.daysAgo}: ${JSON.stringify(r.fieldErrors)}`).toBeNull();
      }
    }
  });

  it("cover every kind in the demo room over twelve weeks, never after today", () => {
    const demo = EXPENSES_BY_ROOM.demo;
    expect(EXPENSE_WEEKS).toBe(12);
    expect(new Set(demo.map((e) => e.kind))).toEqual(new Set(EXPENSE_KINDS.map((k) => k.value)));
    expect(Math.min(...demo.map((e) => e.daysAgo))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...demo.map((e) => e.daysAgo))).toBeLessThan(EXPENSE_WEEKS * 7 + 7);
    // The trucks that drove: 1031–1039, 1040 (D-112 until he left) and 1041 (D-101 until it broke down).
    expect([...new Set(demo.map((e) => e.truck))].sort()).toEqual(["1031", "1032", "1033", "1034", "1035", "1036", "1037", "1038", "1039", "1040", "1041"]);
    // Vendors the end-to-end checks look for in one room and not the other.
    expect(demo.some((e) => e.vendor === "Prairie Fuel Stop #12")).toBe(true);
    expect(demo.some((e) => e.vendor === "Lakeside Truck Wash")).toBe(true);
    expect(EXPENSES_BY_ROOM.other.every((e) => e.vendor !== "Prairie Fuel Stop #12" && e.vendor !== "Lakeside Truck Wash")).toBe(true);
  });

  it("follow the trucks' driving: bought on a day the truck drove, by its driver then", () => {
    const days = demoTruckDays();
    for (const e of EXPENSES_BY_ROOM.demo) {
      const d = days.find((x) => x.truck === e.truck && x.daysAgo === e.daysAgo);
      expect(d, `${e.truck} ${e.kind} ${e.daysAgo} days ago: the truck did not drive that day`).toBeDefined();
      expect(e.driver).toBe(d!.driver);
      const held = DEMO_MASTER_DATA.assignments.find((a) => a.driverNumber === e.driver && a.assetType === "truck" && a.unitNumber === e.truck);
      expect(held, `${e.driver} never held ${e.truck}`).toBeDefined();
      expect(e.daysAgo).toBeLessThanOrEqual(held!.startedDaysAgo);
      expect(e.daysAgo).toBeGreaterThanOrEqual(held!.endedDaysAgo ?? 0);
    }
    // A fill every 900 to 1,300 miles: about 140 to 220 gallons.
    for (const e of EXPENSES_BY_ROOM.demo.filter((x) => x.kind === "fuel")) {
      expect(Number(e.gallons)).toBeGreaterThan(100);
      expect(Number(e.gallons)).toBeLessThan(300);
    }
  });

  it("price fuel between $3 and $4.50 a gallon", () => {
    for (const e of Object.values(EXPENSES_BY_ROOM).flat().filter((x) => x.kind === "fuel")) {
      const cents = Math.round(Number(e.dollars) * 100);
      const milli = Math.round(Number(e.gallons) * 1000);
      const ppg = pricePerGallonCents(cents, milli)!;
      expect(ppg).toBeGreaterThanOrEqual(300);
      expect(ppg).toBeLessThanOrEqual(450);
    }
  });
});
