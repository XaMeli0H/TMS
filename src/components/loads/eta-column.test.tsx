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

const row = (id: string) => ({ id, load_number: id }) as LoadListRow;
const eta = (m: Map<string, ReturnType<typeof estimateStop>>) => etaExtension(m).columns[0];
const cell = (m: Map<string, ReturnType<typeof estimateStop>>, id: string) => render(<div>{eta(m).cell(row(id))}</div>).container;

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
});
