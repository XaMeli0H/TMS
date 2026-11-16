import { daysInWork, maintenanceExportHref, maintenanceHref, maintenanceTotals, parseMaintenancePanel, parseMaintenanceState, reportProblemHref } from "./screen";

const ID = "0b5f4f1e-6c1a-4f3e-9a51-2f9e8c7d6b5a";

describe("parseMaintenanceState", () => {
  it("defaults to Open, page 1, no search or filters", () => {
    expect(parseMaintenanceState({})).toEqual({ tab: "open", q: "", page: 1, unit: "", kind: "", urgency: "" });
    expect(parseMaintenanceState({ q: "**" }).q).toBe(""); // QA MON-5: nothing to search, the box is cleared
  });
  it("reads known values and drops unknown ones", () => {
    expect(parseMaintenanceState({ tab: "completed", q: "  brake ", page: "3", unit: `truck:${ID}`, kind: "tires", urgency: "urgent" })).toEqual({
      tab: "completed",
      q: "brake",
      page: 3,
      unit: `truck:${ID}`,
      kind: "tires",
      urgency: "urgent",
    });
    expect(parseMaintenanceState({ tab: "x", page: "0", unit: "truck:1", kind: "paint", urgency: "now" })).toEqual({ tab: "open", q: "", page: 1, unit: "", kind: "", urgency: "" });
  });
});

describe("links", () => {
  const s = parseMaintenanceState({ tab: "all", q: "brake", page: "2", kind: "repair" });
  it("keeps the state, resets the page on a new filter, opens a panel", () => {
    expect(maintenanceHref(s)).toBe("/maintenance?tab=all&q=brake&kind=repair&page=2");
    expect(maintenanceHref(s, { urgency: "low" })).toBe("/maintenance?tab=all&q=brake&kind=repair&urgency=low");
    expect(maintenanceHref(s, {}, { id: ID })).toBe(`/maintenance?tab=all&q=brake&kind=repair&page=2&id=${ID}`);
    expect(maintenanceExportHref(s)).toBe("/maintenance/export?tab=all&q=brake&kind=repair");
    expect(reportProblemHref(`trailer:${ID}`)).toBe(`/maintenance?new=1&for=trailer%3A${ID}`);
  });
  it("reads the panel", () => {
    expect(parseMaintenancePanel({ id: ID.toUpperCase(), new: "1", for: `truck:${ID}`, edit: "nope" })).toEqual({ id: ID, new: true, for: `truck:${ID}`, edit: null });
  });
});

describe("daysInWork and totals", () => {
  it("counts from the report to completion or today; none for cancelled", () => {
    expect(daysInWork({ status: "in_service", reported_on: "2026-11-10", completed_on: null }, "2026-11-15")).toBe(5);
    expect(daysInWork({ status: "completed", reported_on: "2026-11-10", completed_on: "2026-11-12" }, "2026-11-15")).toBe(2);
    expect(daysInWork({ status: "cancelled", reported_on: "2026-11-10", completed_on: null }, "2026-11-15")).toBeNull();
  });
  it("sums the costs in cents, an unknown one as zero", () => {
    expect(maintenanceTotals([{ total_cents: 12_550 }, { total_cents: null }, { total_cents: 1 }])).toEqual({ count: 3, total_cents: 12_551 });
  });
});
