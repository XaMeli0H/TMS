// The demo truck expenses (scripts/seed-data/expenses.ts, Phase 11) pass the
// same form validation as the screen, name trucks and drivers of their room,
// cover every kind over eight weeks, never fall after today, and give each
// fuel purchase a believable price per gallon.
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { EXPENSE_WEEKS, EXPENSES_BY_ROOM, expenseFields } from "../../../scripts/seed-data/expenses";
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

  it("cover every kind in the demo room over eight weeks, never after today", () => {
    const demo = EXPENSES_BY_ROOM.demo;
    expect(new Set(demo.map((e) => e.kind))).toEqual(new Set(EXPENSE_KINDS.map((k) => k.value)));
    expect(Math.min(...demo.map((e) => e.daysAgo))).toBeGreaterThanOrEqual(0);
    expect(Math.max(...demo.map((e) => e.daysAgo))).toBeLessThan(EXPENSE_WEEKS * 7 + 7);
    expect(new Set(demo.map((e) => e.truck)).size).toBe(9);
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
