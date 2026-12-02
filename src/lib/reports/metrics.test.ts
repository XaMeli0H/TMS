import type { ReportSummaryRow } from "@/types/database";
import { cancelledLine, tonuLine, divRound, emptyShareTenths, formatShare, indicators, perMileCents, pointChange, relativeChange, shareTenths, tiles } from "./metrics";

const summary = (over: Partial<ReportSummaryRow> = {}): ReportSummaryRow => ({
  loads: 12,
  revenue_cents: 2_167_000,
  linehaul_cents: 1_895_000,
  loaded_tenths: 65_810,
  miles_loads: 12,
  miles_revenue_cents: 2_167_000,
  empty_tenths: 11_935,
  empty_base_loaded_tenths: 58_230,
  empty_known: 12,
  on_time: 11,
  on_time_known: 12,
  cancelled_loads: 0,
  cancelled_cents: 0,
  ...over,
});

describe("integer ratios", () => {
  it("rounds halves away from zero, never through floats that drift", () => {
    expect(divRound(5, 2)).toBe(3);
    expect(divRound(-5, 2)).toBe(-3);
    expect(divRound(4, 3)).toBe(1);
    expect(divRound(0, 7)).toBe(0);
    expect(divRound(1, 0)).toBeNull();
    expect(() => divRound(0.5, 1)).toThrow(RangeError);
  });

  it("shares in tenths of a percent, rates in cents per mile", () => {
    expect(shareTenths(11, 12)).toBe(917); // 91.7%
    expect(shareTenths(1, 3)).toBe(333);
    expect(shareTenths(0, 0)).toBeNull();
    // $21,670.00 over 6,581.0 mi = $3.2928… → 329 cents
    expect(perMileCents(2_167_000, 65_810)).toBe(329);
    expect(perMileCents(100, 0)).toBeNull();
    expect(formatShare(917)).toBe("91.7%");
    expect(formatShare(1000)).toBe("100.0%");
    expect(formatShare(null)).toBe("—");
  });

  it("the indicators of a summary", () => {
    expect(indicators(summary())).toEqual({
      revenue: 2_167_000,
      linehaul: 1_895_000,
      loads: 12,
      loadedTenths: 65_810,
      emptyShare: 154, // 11,935 / (65,810 + 11,935) = 15.4%: over every load's miles (owner decision 2026-11-17)
      perMile: 329,
      average: 180_583, // $21,670.00 / 12 = $1,805.833… → $1,805.83
      onTime: 917,
      perTruck: null,
    });
    expect(indicators(summary({ trucks: 4 })).perTruck).toBe(541_750); // $21,670.00 / 4
    expect(indicators(summary({ trucks: 0 })).perTruck).toBeNull();
    expect(indicators(summary({ empty_known: 0, empty_tenths: 0 })).emptyShare).toBeNull();
    expect(indicators(summary({ loads: 0, revenue_cents: 0, loaded_tenths: 0, miles_revenue_cents: 0, empty_tenths: 0, empty_base_loaded_tenths: 0, on_time: 0, on_time_known: 0 }))).toMatchObject({
      emptyShare: null,
      perMile: null,
      average: null,
      onTime: null,
    });
  });
});

describe("changes against the previous period", () => {
  it("relative for amounts and counts, with a tone", () => {
    expect(relativeChange(1125, 1000)).toEqual({ text: "+12.5%", tone: "good" });
    expect(relativeChange(970, 1000)).toEqual({ text: "−3.0%", tone: "bad" });
    expect(relativeChange(1000, 1000)).toEqual({ text: "0.0%", tone: "flat" });
    expect(relativeChange(5, 0)).toBeNull();
    expect(relativeChange(null, 10)).toBeNull();
  });

  it("in points for shares; fewer empty miles is good", () => {
    expect(pointChange(917, 896)).toEqual({ text: "+2.1 pts", tone: "good" });
    expect(pointChange(170, 191, false)).toEqual({ text: "−2.1 pts", tone: "good" });
    expect(pointChange(null, 191)).toBeNull();
  });
});

describe("tiles", () => {
  it("money as the loads list writes it, every indicator with its change", () => {
    const t = tiles(summary(), summary({ loads: 10, revenue_cents: 2_000_000 }));
    expect(t.map((x) => [x.label, x.value, x.change?.text ?? null])).toEqual([
      ["Revenue", "$21,670", "+8.4%"],
      ["Linehaul", "$18,950", "0.0%"],
      ["Loads", "12", "+20.0%"],
      ["Loaded miles", "6,581", "0.0%"],
      ["Empty miles", "15.4%", "0.0 pts"],
      ["Revenue per loaded mile", "$3.29", "0.0%"],
      ["Average per load", "$1,805.83", "−9.7%"],
      ["Average per truck", "—", null],
      ["On-time delivery", "91.7%", "0.0 pts"],
    ]);
    expect(t.every((x) => x.note === undefined)).toBe(true);
  });

  it("says which loads a share leaves out", () => {
    const t = tiles(summary({ empty_known: 3, miles_loads: 11, on_time_known: 10 }), summary());
    expect(Object.fromEntries(t.filter((x) => x.note).map((x) => [x.key, x.note]))).toEqual({
      emptyShare: "3 of 12 loads have empty miles",
      perMile: "1 load without miles left out",
      onTime: "2 loads without times left out",
    });
  });

  it("the cancelled-with-charges line", () => {
    expect(cancelledLine(summary())).toBeNull();
    expect(cancelledLine(summary({ cancelled_loads: 3, cancelled_cents: 489_000 }))).toBe("3 · $4,890");
  });
});

describe("the empty-mile share over every delivered load (owner decision 2026-11-17)", () => {
  // Per-load rows as report_loads gives them (tenths; null = not recorded), summed as report_summary (0028) sums them.
  type L = { loaded: number | null; empty: number | null };
  const summaryOf = (rows: L[]) =>
    summary({
      loads: rows.length,
      loaded_tenths: rows.reduce((a, r) => a + (r.loaded ?? 0), 0),
      empty_tenths: rows.reduce((a, r) => a + (r.empty ?? 0), 0),
      empty_base_loaded_tenths: rows.reduce((a, r) => a + (r.loaded ?? 0), 0),
      empty_known: rows.filter((r) => r.empty !== null).length,
    });

  it("divides all empty miles by all loaded plus empty miles, a missing value as 0", () => {
    const rows: L[] = [
      { loaded: 5000, empty: 500 },
      { loaded: 4000, empty: null },
      { loaded: null, empty: 300 },
      { loaded: 800, empty: 0 },
    ];
    const s = summaryOf(rows);
    // (500 + 300 + 0) / (5,000 + 4,000 + 800 + 800) = 800 / 10,600 = 7.5%; the old rule (loads with both) said 500 / 6,300 = 7.9%.
    expect(indicators(s).emptyShare).toBe(75);
    const tile = tiles(s, s).find((t) => t.key === "emptyShare")!;
    expect([tile.value, tile.note]).toEqual(["7.5%", "3 of 4 loads have empty miles"]);
  });

  it("no load with empty miles: a dash, and says so; the comparison has no change", () => {
    const s = summaryOf([{ loaded: 5000, empty: null }, { loaded: 4000, empty: null }]);
    const tile = tiles(s, summaryOf([{ loaded: 100, empty: 10 }])).find((t) => t.key === "emptyShare")!;
    expect([tile.value, tile.note, tile.change]).toEqual(["—", "No empty miles recorded", null]);
  });

  it("every load with empty miles: no note", () => {
    const s = summaryOf([{ loaded: 1000, empty: 100 }]);
    expect(tiles(s, s).find((t) => t.key === "emptyShare")!.note).toBeUndefined();
    expect(emptyShareTenths(s)).toBe(91);
  });
});

describe("0047", () => {
  it("has a tile for the average gross per truck, a dash without trucks", () => {
    const of = (over: Partial<ReportSummaryRow>) => tiles(summary(over), summary({ trucks: 2 })).find((t) => t.key === "perTruck")!;
    expect(of({ trucks: 4 })).toMatchObject({ label: "Average per truck", value: "$5,417.50", note: "4 trucks with a delivered load" });
    expect(of({ trucks: 0 }).value).toBe("—");
  });

  it("says how much of the revenue is TONU; nothing without any", () => {
    expect(tonuLine(summary({ tonu_cents: 25_000 }))).toBe("$250");
    expect(tonuLine(summary({ tonu_cents: 0 }))).toBeNull();
    expect(tonuLine(summary())).toBeNull();
  });
});
