import type { LoadProfitRow } from "@/types/database";
import { canSeeProfit, profitLines, tripProfit } from "./view";

const row = (o: Partial<LoadProfitRow> = {}): LoadProfitRow => ({
  load_id: "a", revenue_cents: 300_000, lumper_cents: 15_000, driver_pay_cents: 90_000, driver_pay_settled: false,
  commission_cents: 6_000, truck_cost_cents: 80_000, cost_source: "truck", profit_cents: 109_000, missing: null, ...o,
});
const line = (r: LoadProfitRow, label: string) => profitLines(r).find((l) => l.label === label);

describe("profitLines", () => {
  it("lists the parts as they are subtracted, and the estimated profit last", () => {
    expect(profitLines(row()).map((l) => [l.label, l.cents])).toEqual([
      ["Approved charges", 300_000], ["Lumper", -15_000], ["Driver pay", -90_000], ["Commission", -6_000], ["Truck costs", -80_000], ["Estimated profit", 109_000],
    ]);
    expect(line(row(), "Driver pay")?.note).toBe("from pay terms");
    expect(line(row({ driver_pay_settled: true }), "Driver pay")?.note).toBe("from settlement");
  });
  it("marks a fleet average", () => {
    expect(line(row({ cost_source: "fleet" }), "Truck costs")?.note).toBe("fleet average");
    expect(line(row(), "Truck costs")?.note).toBeNull();
  });
  it.each([
    ["truck", "No truck or driver"], ["miles", "No loaded miles"], ["pay_terms", "No pay terms"], ["expenses", "No expense data"],
  ] as const)("an unknown profit (%s) is never zero and says why", (missing, text) => {
    const r = row({ missing, profit_cents: null, ...(missing === "expenses" ? { truck_cost_cents: null, cost_source: "none" as const } : {}) });
    expect(profitLines(r).at(-1)).toEqual({ label: "Estimated profit", cents: null, note: text });
    if (missing === "expenses") expect(line(r, "Truck costs")).toEqual({ label: "Truck costs", cents: null, note: "No expense data" });
  });
  it("a cancelled load: TONU less commission, without empty lines", () => {
    const r = row({ revenue_cents: 20_000, lumper_cents: 0, driver_pay_cents: 0, truck_cost_cents: 0, commission_cents: 600, cost_source: "none", profit_cents: 19_400 });
    expect(profitLines(r).map((l) => l.label)).toEqual(["Approved charges", "Commission", "Estimated profit"]);
  });
});

describe("tripProfit", () => {
  it("adds the loads up; one unknown or missing row makes it unknown", () => {
    expect(tripProfit([row(), row({ load_id: "b", profit_cents: -9_000 })], ["a", "b"])).toBe(100_000);
    expect(tripProfit([row(), row({ load_id: "b", profit_cents: null, missing: "miles" })], ["a", "b"])).toBeNull();
    expect(tripProfit([row()], ["a", "b"])).toBeNull();
    expect(tripProfit([], [])).toBeNull();
  });
});

describe("canSeeProfit", () => {
  it("needs reports view and payroll view", () => {
    const s = (modules: string[]) => ({ isPlatformAdmin: true, organization: { enabled_modules: modules } }) as never;
    expect(canSeeProfit(s(["reports", "payroll"]))).toBe(true);
    expect(canSeeProfit(s(["reports"]))).toBe(false);
    expect(canSeeProfit(s(["payroll"]))).toBe(false);
  });
});
