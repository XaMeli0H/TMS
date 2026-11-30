import { render } from "@testing-library/react";
import type { TrailerListRow as Trailer, TruckListRow as Truck } from "@/types/database";
import { trailerColumns } from "@/components/trailers/trailer-columns";
import { truckColumns } from "./truck-columns";

// FL-17: the Unit column fits a 12-character unit number before cutting it,
// and the cut number's full text is its tooltip.
describe("Unit column of /trucks and /trailers", () => {
  const unit = "ABCDEFGHIJKLMNOPQRST";
  for (const [name, columns] of [
    ["trucks", truckColumns({ today: "2026-11-17" } as Parameters<typeof truckColumns>[0])],
    ["trailers", trailerColumns({ today: "2026-11-17" } as Parameters<typeof trailerColumns>[0])],
  ] as const) {
    it(`${name}: the cell has the full number as its title and room for 12 characters`, () => {
      const col = (columns as { key: string; width?: number; cell: (r: Truck & Trailer) => unknown }[]).find((c) => c.key === "unit")!;
      expect(col.width).toBeGreaterThanOrEqual(12 * 9 + 26);
      const { container } = render(<>{col.cell({ unit_number: unit } as Truck & Trailer) as React.ReactNode}</>);
      expect(container.querySelector(`[title="${unit}"]`)).not.toBeNull();
    });
  }
});
