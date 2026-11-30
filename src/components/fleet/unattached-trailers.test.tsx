import { render, screen, within } from "@testing-library/react";
import type { FleetUnattachedTrailerRow } from "@/types/database";
import { UnattachedTrailers } from "./unattached-trailers";

const trailer = (unit: string, placeId: string | null, yard: string | null): FleetUnattachedTrailerRow => ({
  id: `id-${unit}`,
  organization_id: "o1",
  unit_number: unit,
  status: "active",
  plate_number: null,
  plate_state: null,
  equipment_type: "dry_van",
  type_label: null,
  ownership: "owned",
  ownership_label: null,
  driver_id: null,
  driver_name: null,
  archived_at: null,
  home_place_id: placeId,
  home_yard_name: yard,
});

const rows = [trailer("T-1", "p1", "Demo Carrier Yard"), trailer("T-2", null, null), trailer("T-3", "p1", "Demo Carrier Yard")];
const units = (el: HTMLElement) => within(el).getAllByRole("link").map((a) => a.textContent);

describe("UnattachedTrailers", () => {
  it("with yards shows a Yard column and a row group per home yard, headed by a row header across the table", () => {
    const { container } = render(<UnattachedTrailers rows={rows} total={3} canOpenDrivers={false} yards />);
    // The group headings are not column headers.
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Unit", "Yard", "Type", "Status", "Ownership", "Plate"]);
    const demo = screen.getByRole("rowheader", { name: "Demo Carrier Yard · 2" });
    const none = screen.getByRole("rowheader", { name: "No home yard · 1" });
    for (const h of [demo, none]) {
      expect(h).toHaveAttribute("scope", "rowgroup");
      expect(h).toHaveAttribute("colspan", "6");
    }
    // Each group is its own tbody, its heading the first row.
    const bodies = Array.from(container.querySelectorAll("tbody"));
    expect(bodies).toHaveLength(2);
    expect(bodies[0].rows[0]).toContainElement(demo);
    expect(bodies[1].rows[0]).toContainElement(none);
    expect(units(bodies[0])).toEqual(["T-1", "T-3"]);
    expect(units(bodies[1])).toEqual(["T-2"]);
    expect(screen.getAllByRole("cell", { name: "Demo Carrier Yard" })).toHaveLength(2);
  });

  it("with Drivers view and yards the headings span all seven columns", () => {
    render(<UnattachedTrailers rows={rows} total={3} canOpenDrivers yards />);
    expect(screen.getAllByRole("columnheader")).toHaveLength(7);
    for (const name of ["Demo Carrier Yard · 2", "No home yard · 1"]) expect(screen.getByRole("rowheader", { name })).toHaveAttribute("colspan", "7");
  });

  it("without yards is the plain table", () => {
    render(<UnattachedTrailers rows={rows} total={3} canOpenDrivers={false} yards={false} />);
    expect(screen.queryByRole("columnheader", { name: "Yard" })).toBeNull();
    expect(screen.queryByText(/No home yard/)).toBeNull();
    expect(screen.queryByText(/Demo Carrier Yard/)).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("with yards but no trailer in a yard whose name can be read: exactly the plain table (a room without home yards)", () => {
    // The second trailer's yard name is unreadable to this reader (places RLS): it counts as no yard.
    const yardless = [trailer("T-1", null, null), trailer("T-2", "p1", null)];
    for (const canOpenDrivers of [false, true]) {
      const plain = render(<UnattachedTrailers rows={yardless} total={2} canOpenDrivers={canOpenDrivers} yards={false} />).container;
      const withYards = render(<UnattachedTrailers rows={yardless} total={2} canOpenDrivers={canOpenDrivers} yards />).container;
      expect(withYards.innerHTML).toBe(plain.innerHTML);
      expect(within(withYards).queryByRole("columnheader", { name: "Yard" })).toBeNull();
      expect(within(withYards).queryByRole("rowheader")).toBeNull();
      expect(withYards.querySelectorAll("tbody")).toHaveLength(1);
      expect(units(withYards)).toEqual(["T-1", "T-2"]);
    }
  });
});
