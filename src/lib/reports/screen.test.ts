import type { ReportBreakdownRow } from "@/types/database";
import { breakdownCsv } from "./csv";
import { breakdownLines, deliveredHref, loadsHref, parseReportsState, reportsExportHref, reportsHref, resolvePeriod, sortHref, sortLines } from "./screen";

const UUID = "00000000-0000-4000-8000-000000000001";
const UUID2 = "00000000-0000-4000-8000-000000000002";

describe("URL state", () => {
  it("defaults: this month, customers, revenue descending", () => {
    const s = parseReportsState({});
    expect(s).toEqual({ period: "this_month", range: null, by: "customers", sort: { key: "revenue", dir: "desc" } });
    expect(reportsHref(s)).toBe("/reports");
  });

  it("reads a preset, a tab and a sort, and writes them back", () => {
    const s = parseReportsState({ period: "last_week", by: "drivers", sort: "name" });
    expect(s).toEqual({ period: "last_week", range: null, by: "drivers", sort: { key: "name", dir: "asc" } });
    expect(reportsHref(s)).toBe("/reports?period=last_week&by=drivers&sort=name");
  });

  it("two real dates make a custom range, whatever the preset says; anything less is the default", () => {
    expect(parseReportsState({ period: "last_week", from: "2026-11-10", to: "2026-11-01" })).toMatchObject({ period: "custom", range: { from: "2026-11-10", to: "2026-11-01" } });
    expect(parseReportsState({ from: "2026-11-10" })).toMatchObject({ period: "this_month", range: null });
    expect(parseReportsState({ from: "2026-02-30", to: "2026-03-01" })).toMatchObject({ period: "this_month", range: null });
    expect(parseReportsState({ period: "yesterday", by: "routes", sort: "-margin" })).toEqual(parseReportsState({}));
  });

  it("a preset link drops the custom range; the tab and sort stay", () => {
    const s = parseReportsState({ from: "2026-11-01", to: "2026-11-10", by: "trucks", sort: "-miles" });
    expect(reportsHref(s)).toBe("/reports?from=2026-11-01&to=2026-11-10&by=trucks&sort=-miles");
    expect(reportsHref(s, { period: "last_90" })).toBe("/reports?period=last_90&by=trucks&sort=-miles");
    expect(reportsHref(s, { by: "customers" })).toBe("/reports?from=2026-11-01&to=2026-11-10&sort=-miles");
  });

  it("resolves the period on the room's today; the export names the resolved dates", () => {
    const s = parseReportsState({ period: "last_week", by: "dispatchers" });
    const p = resolvePeriod(s, "2026-11-18");
    expect(p).toMatchObject({ from: "2026-11-09", to: "2026-11-15", clipped: false });
    expect(reportsExportHref(s, p)).toBe("/reports/export?from=2026-11-09&to=2026-11-15&by=dispatchers");
    expect(resolvePeriod(parseReportsState({ from: "2026-11-10", to: "2026-11-01" }), "2026-11-18")).toMatchObject({ from: "2026-11-01", to: "2026-11-10" });
  });

  it("a column header flips its own direction and starts others descending, names ascending", () => {
    const s = parseReportsState({});
    expect(sortHref(s, "revenue")).toBe("/reports?sort=revenue");
    expect(sortHref(s, "loads")).toBe("/reports?sort=-loads");
    expect(sortHref(s, "name")).toBe("/reports?sort=name");
  });
});

describe("breakdown lines", () => {
  const rows: ReportBreakdownRow[] = [
    { key: UUID, name: "TQL", inactive: false, loads: 3, revenue_cents: 600_000, loaded_tenths: 15_000, miles_revenue_cents: 600_000, on_time: 2, on_time_known: 3 },
    { key: UUID2, name: "Echo", inactive: false, loads: 1, revenue_cents: 300_000, loaded_tenths: 0, miles_revenue_cents: 0, on_time: 0, on_time_known: 0 },
    { key: null, name: null, inactive: false, loads: 1, revenue_cents: 100_000, loaded_tenths: 5_000, miles_revenue_cents: 100_000, on_time: 1, on_time_known: 1 },
  ];

  it("names the row without a value and computes the ratios from the integers", () => {
    const lines = breakdownLines(rows, "drivers", 1_000_000);
    expect(lines.map((l) => [l.name, l.shareTenths, l.perMileCents, l.onTimeTenths])).toEqual([
      ["TQL", 600, 400, 667],
      ["Echo", 300, null, null],
      ["No driver", 100, 200, 1000],
    ]);
    expect(breakdownLines([{ ...rows[0], name: null }], "dispatchers", 600_000)[0].name).toBe("Unnamed member");
  });

  it("marks a dispatcher deactivated since as inactive, in the loads screens' wording, and still links to the loads it counted", () => {
    const p = { from: "2026-11-01", to: "2026-11-15" };
    const [gone, unnamed, active] = breakdownLines(
      [
        { ...rows[0], name: "Dana Fox", inactive: true },
        { ...rows[1], name: null, inactive: true },
        { ...rows[0], key: UUID2, name: "Sam Reed" },
      ],
      "dispatchers",
      1_000_000,
    );
    expect([gone.name, gone.inactive]).toEqual(["Dana Fox · inactive", true]);
    expect([unnamed.name, unnamed.inactive]).toEqual(["Inactive member", true]);
    expect([active.name, active.inactive]).toEqual(["Sam Reed", false]);
    // The same link as an active dispatcher's: the loads list accepts a former member's id from a link.
    expect(loadsHref("dispatchers", gone.key, p)).toBe(`/loads?tab=delivered&f.dispatcher=${UUID}&f.delivered=2026-11-01..2026-11-15`);
  });

  it("sorts by any column; empty values last either way; ties by name", () => {
    const lines = breakdownLines(rows, "customers", 1_000_000);
    expect(sortLines(lines, { key: "revenue", dir: "desc" }).map((l) => l.name)).toEqual(["TQL", "Echo", "No customer"]);
    expect(sortLines(lines, { key: "revenue", dir: "asc" }).map((l) => l.name)).toEqual(["No customer", "Echo", "TQL"]);
    expect(sortLines(lines, { key: "rate", dir: "asc" }).map((l) => l.name)).toEqual(["No customer", "TQL", "Echo"]);
    expect(sortLines(lines, { key: "rate", dir: "desc" }).map((l) => l.name)).toEqual(["TQL", "No customer", "Echo"]);
    expect(sortLines(lines, { key: "loads", dir: "desc" }).map((l) => l.name)).toEqual(["TQL", "Echo", "No customer"]);
    expect(sortLines(lines, { key: "name", dir: "asc" }).map((l) => l.name)).toEqual(["Echo", "No customer", "TQL"]);
  });

  it("leads customers and dispatchers to the Delivered tab with the period; drivers and trucks nowhere", () => {
    const p = { from: "2026-11-01", to: "2026-11-15" };
    expect(loadsHref("customers", UUID, p)).toBe(`/loads?tab=delivered&f.customer=${UUID}&f.delivered=2026-11-01..2026-11-15`);
    expect(loadsHref("dispatchers", UUID, p)).toBe(`/loads?tab=delivered&f.dispatcher=${UUID}&f.delivered=2026-11-01..2026-11-15`);
    expect(loadsHref("dispatchers", null, p)).toBeNull();
    expect(loadsHref("drivers", UUID, p)).toBeNull();
    expect(loadsHref("trucks", UUID, p)).toBeNull();
    expect(deliveredHref(p)).toBe("/loads?tab=delivered&f.delivered=2026-11-01..2026-11-15");
  });

  it("exports the lines as numbers a spreadsheet reads", () => {
    const csv = breakdownCsv("customers", breakdownLines(rows, "customers", 1_000_000));
    expect(csv.split("\r\n")).toEqual([
      "﻿Customer,Loads,Revenue,Revenue share %,Loaded miles,Revenue per loaded mile,On-time loads,Loads with arrival and window,On-time %",
      "TQL,3,6000.00,60.0,1500.0,4.00,2,3,66.7",
      "Echo,1,3000.00,30.0,0.0,,0,0,",
      "No customer,1,1000.00,10.0,500.0,2.00,1,1,100.0",
      "",
    ]);
  });
});
