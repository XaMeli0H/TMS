import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTablePrefs: vi.fn().mockResolvedValue({ ok: true }) }));

import { GridColumnsMenu, type ColumnChoice } from "./grid-columns-menu";

const cols: ColumnChoice[] = [
  { key: "truck", header: "Truck", hideable: false, pinned: true, visible: true },
  { key: "status", header: "Status", hideable: true, visible: true },
  { key: "driver", header: "Driver", hideable: true, visible: true },
];

describe("GridColumnsMenu", () => {
  it("offers drag handles instead of arrows", () => {
    render(<GridColumnsMenu tableKey="fleet" columns={cols} defaults={cols} widths={{}} />);
    fireEvent.click(screen.getByText("Columns"));
    expect(screen.getByRole("button", { name: "Drag Status" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Drag Driver" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Move Status up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move Status down" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reset to default" })).toBeTruthy();
  });
});
