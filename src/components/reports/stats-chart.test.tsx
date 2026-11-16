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
    const last = container.querySelectorAll('g[data-group="last"] rect');
    const cur = container.querySelectorAll('g[data-group="this"] rect');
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
