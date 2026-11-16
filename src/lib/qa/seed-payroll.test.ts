// The demo pay (scripts/seed-data/payroll.ts, Phase 10) goes through the
// same form validation as the screens and names drivers of its room; the
// seeded settlements cover every state (planSettlements), leave today's week
// to Build settlements, and every attached amount finds its settlement.
import { DEMO_MASTER_DATA, OTHER_ROOM_MASTER_DATA } from "../../../scripts/seed-data/master-data";
import { DEMO_ITEMS, DEMO_TERMS, OTHER_ROOM_TERMS, termsFields } from "../../../scripts/seed-data/payroll";
import { planSettlements, settlementForItem } from "../../../scripts/seed-steps/payroll";
import { addDays } from "@/lib/accounting/dates";
import { parsePayItem, parsePayTerms } from "@/lib/payroll/form";
import { itemDateWindow, weekStartOf } from "@/lib/payroll/week";

const today = "2026-11-18"; // a Wednesday
const numbers = (d: typeof DEMO_MASTER_DATA) => d.drivers.map((x) => x.fields.driver_number);

describe("demo pay", () => {
  it("terms pass the form and name drivers of their room, both ways of paying; D-110 has none", () => {
    for (const [terms, data] of [[DEMO_TERMS, DEMO_MASTER_DATA], [OTHER_ROOM_TERMS, OTHER_ROOM_MASTER_DATA]] as const) {
      for (const t of terms) {
        expect(numbers(data)).toContain(t.driver);
        const r = parsePayTerms(termsFields(t));
        expect(r.ok ? null : `${t.driver}: ${JSON.stringify(r.fieldErrors)}`).toBeNull();
      }
    }
    expect(new Set(DEMO_TERMS.map((t) => t.method))).toEqual(new Set(["per_mile", "percent"]));
    expect(DEMO_TERMS.some((t) => t.driver === "D-110")).toBe(false);
    expect(DEMO_TERMS.some((t) => t.driver === "D-111")).toBe(true);
    expect(new Set(DEMO_TERMS.map((t) => t.driver)).size).toBe(DEMO_TERMS.length);
  });

  it("amounts pass the form, with waiting and attached ones", () => {
    for (const x of DEMO_ITEMS) {
      expect(numbers(DEMO_MASTER_DATA)).toContain(x.driver);
      const r = parsePayItem({ kind: x.kind, item_on: addDays(today, -x.daysAgo), amount: x.dollars, note: x.note, load_id: "" }, itemDateWindow({ today }));
      expect(r.ok ? null : `${x.note}: ${JSON.stringify(r.fieldErrors)}`).toBeNull();
    }
    expect(DEMO_ITEMS.some((x) => x.attach)).toBe(true);
    expect(DEMO_ITEMS.some((x) => !x.attach)).toBe(true);
  });

  it("an escrow refund is seeded only for a driver who pays into escrow (QA MON-2: no negative balance)", () => {
    const withEscrow = new Set(DEMO_TERMS.filter((t) => t.escrowWeekly).map((t) => t.driver));
    for (const x of DEMO_ITEMS.filter((i) => i.kind === "escrow_refund")) expect(withEscrow.has(x.driver)).toBe(true);
  });

  it("plans every state from the delivered weeks and leaves today's week to Build settlements", () => {
    const current = weekStartOf(today);
    const last = addDays(current, -7);
    const groups = [
      { driver: "D-112", week: addDays(current, -49) },
      { driver: "D-109", week: addDays(current, -35) },
      { driver: "D-108", week: addDays(current, -14) },
      { driver: "D-103", week: last },
      { driver: "D-101", week: last },
      { driver: "D-102", week: current },
    ];
    const plan = planSettlements(groups, today);
    expect(plan.map((p) => [p.driver, p.status, p.voidFirst])).toEqual([
      ["D-112", "paid", false],
      ["D-109", "paid", true],
      ["D-108", "approved", false],
      ["D-101", "approved", false],
      ["D-103", "draft", false],
    ]);
  });

  it("still gives every state when only the two oldest weeks and last week have loads", () => {
    const current = weekStartOf(today);
    const plan = planSettlements(
      [
        { driver: "D-112", week: addDays(current, -49) },
        { driver: "D-109", week: addDays(current, -35) },
        { driver: "D-105", week: addDays(current, -7) },
        { driver: "D-108", week: addDays(current, -7) },
      ],
      today,
    );
    expect(new Set(plan.map((p) => p.status))).toEqual(new Set(["paid", "approved", "draft"]));
    expect(plan.some((p) => p.voidFirst)).toBe(true);
  });

  it("puts an attached amount on its driver's first settlement paid on or after its day", () => {
    const current = weekStartOf(today);
    const plan = planSettlements([{ driver: "D-109", week: addDays(current, -35) }, { driver: "D-109", week: addDays(current, -7) }], today);
    expect(settlementForItem({ driver: "D-109", item_on: addDays(current, -34) }, plan)?.week).toBe(addDays(current, -35));
    expect(settlementForItem({ driver: "D-109", item_on: addDays(current, -20) }, plan)?.week).toBe(addDays(current, -7));
    expect(settlementForItem({ driver: "D-108", item_on: addDays(current, -34) }, plan)).toBeNull();
  });
});
