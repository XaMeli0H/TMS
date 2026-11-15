import { cleanup, render, screen, within } from "@testing-library/react";
import { GRV, loadRow, PDX, place, stopView } from "@/lib/loads/form-model.fixtures";
import type { LoadDetail } from "@/lib/loads/types";
import { LoadWarnings } from "./load-warnings";

// Fix wave D (D-1, D-2): the warnings block of the load card.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-15T18:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

const banned = { ...place, id: "BG", name: "Border Gateway Warehouse", is_banned: true };

function detail(status: LoadDetail["load"]["status"]): LoadDetail {
  return {
    load: loadRow({
      status,
      driver_id: "D-1",
      driver_name: "Victor Okafor",
      driver_status: "active",
      driver_cdl_expires_on: "2025-10-01",
      truck_id: "T-1",
      truck_unit: "1031",
      truck_status: "active",
      truck_inspection_expires_on: "2026-11-02",
      driver_other_loads: [{ id: "L-16", load_number: "2611-00016", status: "loaded" }],
    }),
    stops: [
      stopView(banned, { id: "S-1", sequence: 1, stop_type: "pickup", appointment_start: "2026-11-16T13:00:00Z" }),
      stopView(GRV, { id: "S-2", sequence: 2, stop_type: "pickup", appointment_start: "2026-11-17T13:00:00Z" }),
      stopView(PDX, { id: "S-3", sequence: 3, stop_type: "delivery", appointment_start: "2026-11-20T15:00:00Z" }),
    ],
    charges: [],
    events: [],
  };
}

describe("LoadWarnings", () => {
  it("one block of short lines: danger tone for the banned place and the expired CDL, the other load linked", () => {
    render(<LoadWarnings detail={detail("assigned")} tz="America/Chicago" />);
    const list = screen.getByRole("list", { name: "Warnings" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      // The fixed order (R-6): danger lines (banned place, then the papers), the units' lines, then "is also on".
      "Pickup 1, Border Gateway Warehouse, is banned",
      "Victor Okafor: CDL expired Oct 1, 2025",
      "Truck 1031: annual inspection expired Nov 2, 2026",
      "Victor Okafor is also on 2611-00016 (loaded)",
    ]);
    expect(items[0]).toHaveClass("text-bad");
    expect(items[1]).toHaveClass("text-bad");
    expect(items[3]).toHaveClass("text-warn");
    expect(within(items[3]).getByRole("link", { name: "2611-00016" })).toHaveAttribute("href", "/loads?id=L-16");
  });

  it("nothing on a delivered or cancelled load", () => {
    const { container } = render(
      <>
        <LoadWarnings detail={detail("delivered")} tz="America/Chicago" />
        <LoadWarnings detail={detail("cancelled")} tz="America/Chicago" />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
