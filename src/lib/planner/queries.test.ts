// The Planner's reads (Phase 9): the two planner views only, every read bound
// to the given room, the loads bounded by the week, each read paged with a
// total order. A recording query builder stands in for Supabase.
import { getPlannerData } from "./queries";
import { plannerWeek } from "./week";

vi.mock("server-only", () => ({}));

type Call = { table: string; steps: [string, unknown[]][] };
let calls: Call[] = [];
let rowsFor: (table: string, steps: Call["steps"]) => unknown[] = () => [];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const call: Call = { table, steps: [] };
      calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "is", "lt", "gte", "order", "range"]) {
        b[m] = (...args: unknown[]) => {
          call.steps.push([m, args]);
          return b;
        };
      }
      b.then = (ok: (r: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve({ data: rowsFor(table, call.steps), error: null }).then(ok, bad);
      return b;
    },
  }),
}));

const WEEK = plannerWeek("2026-11-16", "2026-11-18", "America/Chicago");

beforeEach(() => {
  calls = [];
  rowsFor = () => [];
});

describe("getPlannerData", () => {
  it("reads the room's drivers and its week's loads, dated and undated, from the planner views only", async () => {
    await getPlannerData("ORG", WEEK.boundaries);
    expect(calls.map((c) => c.table).sort()).toEqual(["planner_driver_list", "planner_load_list", "planner_load_list"]);
    for (const c of calls) {
      expect(c.steps).toContainEqual(["eq", ["organization_id", "ORG"]]);
      expect(c.steps.some(([m]) => m === "range")).toBe(true);
    }
    const drivers = calls.find((c) => c.table === "planner_driver_list")!;
    expect(drivers.steps.filter(([m]) => m === "order").map(([, a]) => a[0])).toEqual(["driver_name", "driver_id"]);
    const [dated, undated] = calls.filter((c) => c.table === "planner_load_list");
    expect(dated.steps).toContainEqual(["lt", ["trip_start", "2026-11-23T06:00:00.000Z"]]);
    expect(dated.steps).toContainEqual(["gte", ["trip_end", "2026-11-16T06:00:00.000Z"]]);
    expect(undated.steps).toContainEqual(["is", ["trip_start", null]]);
    for (const c of [dated, undated]) {
      expect(c.steps).toContainEqual(["order", ["id"]]);
      const select = String(c.steps.find(([m]) => m === "select")![1][0]);
      expect(select).not.toContain("*");
      expect(select.split(", ")).toContain("trip_end");
      // The board writes "FCFS" from these two (0046).
      expect(select.split(", ")).toEqual(expect.arrayContaining(["first_pickup_fcfs", "last_delivery_fcfs"]));
    }
  });

  it("returns both kinds of loads together, and pages a long list", async () => {
    rowsFor = (table, steps) => {
      if (table !== "planner_load_list") return [];
      const [from, to] = steps.find(([m]) => m === "range")![1] as [number, number];
      const undated = steps.some(([m]) => m === "is");
      if (undated) return from === 0 ? [{ id: "u1" }] : [];
      // 501 dated rows: a full first page, then one more.
      return Array.from({ length: Math.max(0, Math.min(to, 500) - from + 1) }, (_, k) => ({ id: `d${from + k}` }));
    };
    const { loads } = await getPlannerData("ORG", WEEK.boundaries);
    expect(loads).toHaveLength(502);
    expect(loads.at(-1)).toEqual({ id: "u1" });
  });
});
