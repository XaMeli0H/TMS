import { render, screen, within } from "@testing-library/react";
import { enteredStats } from "@/lib/reports/stats-charts";
import { weekPair } from "@/lib/reports/stats";
import { StatsChart } from "./stats-chart";

const pair = weekPair("2026-11-18"); // last week Nov 8–14, this week Nov 15–21
const rows = [
  { day: "2026-11-09", dispatcher_member_id: "m1", dispatcher_name: "Dana Whitfield", loads: 2, linehaul_cents: 0 },
  { day: "2026-11-09", dispatcher_member_id: "m2", dispatcher_name: "Sam Reed", loads: 1, linehaul_cents: 0 },
  { day: "2026-11-16", dispatcher_member_id: "m1", dispatcher_name: "Dana Whitfield", loads: 1, linehaul_cents: 0 },
  { day: "2026-11-16", dispatcher_member_id: "m2", dispatcher_name: "Sam Reed", loads: 3, linehaul_cents: 0 },
];

describe("Loads entered: last week's bar (QA MON-10)", () => {
  it("is split by the same series as this week's, in their lighter tints, never one flat colour", () => {
    const { container } = render(<StatsChart id="c" title="Loads entered" chart={enteredStats(rows, pair).loads} firstColumn="Day" />);
    const last = container.querySelectorAll('svg[data-drawing="desktop"] g[data-group="last"] rect');
    const cur = container.querySelectorAll('svg[data-drawing="desktop"] g[data-group="this"] rect');
    const fills = (list: NodeListOf<Element>) => [...list].map((r) => [...r.classList].find((c) => c.startsWith("fill-")));
    expect(fills(cur)).toEqual(["fill-series-1", "fill-series-2"]);
    expect(fills(last)).toEqual(["fill-series-1-tint", "fill-series-2-tint"]);
    for (const g of container.querySelectorAll("g[data-group]")) expect(g.getAttribute("opacity")).toBeNull();
  });

  it("the table keeps both weeks by dispatcher", () => {
    render(<StatsChart id="c" title="Loads entered" chart={enteredStats(rows, pair).loads} firstColumn="Day" />);
    const table = screen.getByRole("table", { name: "Loads entered" });
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Day", "Last week: Sam Reed", "Last week: Dana Whitfield", "Last week: Total", "This week: Sam Reed", "This week: Dana Whitfield", "This week: Total"]);
  });
});

describe("the phone's drawing (docs/mobile.md)", () => {
  it("draws each chart twice from the same data: the desktop svg hidden below 768px, the phone's narrower one from 768px up hidden", () => {
    const { container } = render(<StatsChart id="c" title="Loads entered" chart={enteredStats(rows, pair).loads} firstColumn="Day" />);
    const desk = container.querySelector('svg[data-drawing="desktop"]')!;
    const phone = container.querySelector('svg[data-drawing="phone"]')!;
    expect(desk.getAttribute("viewBox")).toBe("0 0 640 220");
    expect(desk).toHaveClass("max-md:hidden");
    expect(phone.getAttribute("viewBox")).toBe("0 0 340 210");
    expect(phone).toHaveClass("md:hidden");
    // The same bars in both, and one table for screen readers.
    expect(phone.querySelectorAll("rect")).toHaveLength(desk.querySelectorAll("rect").length);
    expect(screen.getAllByRole("table")).toHaveLength(1);
  });

  it("thins the x labels of 52 weeks so none overlaps, and drops the bar values that would collide", () => {
    const weeks = Array.from({ length: 52 }, (_, i) => ({ key: `w${i}`, label: `Nov ${(i % 28) + 1}`, title: `Week ${i}` }));
    const chart = { kind: "bars" as const, unit: "count" as const, categories: weeks, groups: [{ key: "all", label: "", faded: false }], series: [{ key: "s", label: "Loads", tone: 1 as const }], values: weeks.map((_, i) => [[100 + i]]) };
    const { container } = render(<StatsChart id="c" title="Loads" chart={chart} firstColumn="Week" />);
    const phone = container.querySelector('svg[data-drawing="phone"]')!;
    const labels = [...phone.querySelectorAll("text")].filter((t) => t.textContent?.startsWith("Nov"));
    expect(labels.length).toBeGreaterThan(2);
    expect(labels.length).toBeLessThanOrEqual(7);
    // No value labels above 52 bars of 4px.
    expect([...phone.querySelectorAll("g[data-group] text")]).toHaveLength(0);
    for (const r of phone.querySelectorAll("rect")) expect(Number(r.getAttribute("width"))).toBeGreaterThanOrEqual(3.5);
  });
});
