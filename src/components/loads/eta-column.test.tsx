import "@testing-library/jest-dom/vitest";
import { render } from "@testing-library/react";
import { estimateStop } from "@/lib/dispatch/eta";
import type { LoadListRow } from "@/types/database";
import { etaExtension } from "./eta-column";
import { loadColumns } from "./load-columns";

const NOW = new Date("2026-11-16T15:00:00Z");
const GRV = { lat: 39.8784, lng: -82.8838 };
const PDX = { lat: 45.5152, lng: -122.6784 };
/** Task 7's W4: Groveport → Portland, clock 370 → −26 min, at risk. */
const W4 = estimateStop({
  now: NOW,
  position: { ...GRV, located_at: "2026-11-16T15:00:00Z" },
  driveRemainingMin: 370,
  stop: { ...PDX, appointment_start: "2026-11-16T13:00:00Z", appointment_end: "2026-11-20T03:00:00Z", arrived_at: null },
});
const ASSUMED = estimateStop({
  now: NOW,
  position: { ...GRV, located_at: "2026-11-16T15:00:00Z" },
  driveRemainingMin: null,
  stop: { ...PDX, appointment_start: "2026-11-16T13:00:00Z", appointment_end: "2026-11-25T03:00:00Z", arrived_at: null },
});
const NO_POS = estimateStop({ now: NOW, position: null, driveRemainingMin: null, stop: { ...PDX, appointment_start: "2026-11-20T03:00:00Z", appointment_end: null, arrived_at: null } });

const row = (id: string, o: Partial<LoadListRow> = {}) => ({ id, load_number: id, current_stop_city: "Memphis", current_stop_state: "TN", ...o }) as LoadListRow;
const QUEUED = { state: "queued", risk: "unknown", afterLoadId: "L16", afterLoadNumber: "2611-00016" } as const;
const eta = (m: Map<string, ReturnType<typeof estimateStop>>) => etaExtension(m).columns[0];
const cell = (m: Map<string, ReturnType<typeof estimateStop>>, id: string, o: Partial<LoadListRow> = {}) => render(<div>{eta(m).cell(row(id, o))}</div>).container;

describe("etaExtension", () => {
  it("sits between Delivery and Rate", () => {
    expect(
      loadColumns([etaExtension(new Map([["L1", W4]]))])
        .map((c) => c.key)
        .slice(5, 8),
    ).toEqual(["delivery", "eta", "rate"]);
    expect(eta(new Map())).toMatchObject({ key: "eta", header: "ETA buffer", align: "right", hideable: true });
  });

  it("renders −0h 26m in warn and '2,444 mi left', and — for a row without an estimate", () => {
    const m = new Map([["L1", W4]]);
    const c = cell(m, "L1");
    expect(c).toHaveTextContent("−0h 26m");
    expect(c).toHaveTextContent("2,444 mi left");
    expect(c.querySelector(".text-warn")).toHaveTextContent("−0h 26m");
    expect(cell(m, "L2").textContent).toBe("—");
  });

  it("marks a buffer on assumed hours, and says plainly when there is no live data", () => {
    expect(cell(new Map([["L1", ASSUMED]]), "L1")).toHaveTextContent("assumed hours");
    expect(cell(new Map([["L1", NO_POS]]), "L1")).toHaveTextContent("No live data");
  });

  it("exports signed minutes in CSV", () => {
    const m = new Map([
      ["L1", W4],
      ["L3", NO_POS],
    ]);
    expect(eta(m).csv!(row("L1"))).toBe("-26");
    expect(eta(m).csv!(row("L2"))).toBe("");
    expect(eta(m).csv!(row("L3"))).toBe("");
  });

  // ── Fix wave C-1 and C-2 ──
  it("a load queued behind its truck's load reads 'Queued after' over the number, both muted, no miles; tooltip 'After 2611-00016'; its CSV buffer and stop are empty (R-5)", () => {
    const m = new Map([["L19", QUEUED]]);
    const c = cell(m, "L19");
    const lines = Array.from(c.querySelectorAll("[title] > div"));
    expect(lines.map((l) => l.textContent)).toEqual(["Queued after", "2611-00016"]);
    for (const l of lines) expect(l).toHaveClass("text-muted");
    expect(c.querySelector("[title]")).toHaveAttribute("title", "After 2611-00016");
    expect(c).not.toHaveTextContent("mi left");
    expect(eta(m).csv!(row("L19"))).toBe("");
    expect(eta(m).csvColumns!.map((f) => f.csv(row("L19")))).toEqual(["", ""]);
  });

  it("names the next stop in the cell's tooltip; keeps 98 px", () => {
    const m = new Map([["L1", W4]]);
    expect(cell(m, "L1").querySelector("[title]")).toHaveAttribute("title", "Next stop: Memphis, TN");
    expect(cell(m, "L1", { current_stop_city: null, current_stop_state: null }).querySelector("[title]")).toBeNull();
    expect(eta(m).width).toBe(98);
  });

  it("CSV: 'ETA buffer (min)' then 'ETA stop' with the stop's city and state", () => {
    const m = new Map([
      ["L1", W4],
      ["L3", NO_POS],
    ]);
    const f = eta(m).csvColumns!;
    expect(f.map((x) => x.header)).toEqual(["ETA buffer (min)", "ETA stop"]);
    expect(f.map((x) => x.csv(row("L1")))).toEqual(["-26", "Memphis, TN"]);
    expect(f.map((x) => x.csv(row("L2")))).toEqual(["", ""]);
    expect(f.map((x) => x.csv(row("L3")))).toEqual(["", "Memphis, TN"]);
  });
});

describe("etaExtension: a truck at its current stop with stops ahead (fix wave 1115, item 1)", () => {
  it("shows the next leg, not '0 mi left', and the tooltip names both stops", () => {
    const base = estimateStop({ now: NOW, position: { ...GRV, located_at: "2026-11-16T15:00:00Z" }, driveRemainingMin: 600, stop: { ...GRV, appointment_start: "2026-11-16T13:00:00Z", appointment_end: "2026-11-16T20:00:00Z", arrived_at: null } });
    const e = { ...base, next: { stopId: "S3", place: "El Paso, TX", stopType: "delivery", miles: 412, drivingMin: 450, breaks: 0 } } as ReturnType<typeof estimateStop>;
    const c = cell(new Map([["L1", e]]), "L1");
    expect(c).toHaveTextContent("412 mi to next stop");
    expect(c).not.toHaveTextContent("0 mi left");
    expect(c.querySelector("[title]")).toHaveAttribute("title", "At Memphis, TN · next stop El Paso, TX, 412 mi");
  });
});
