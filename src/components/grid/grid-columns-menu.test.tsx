import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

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
    expect(screen.getByRole("button", { name: "Drag Driver" })).toHaveClass("max-md:size-11"); // 44×44 on a phone
    expect(screen.queryByRole("button", { name: "Move Status up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move Status down" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reset to default" })).toBeTruthy();
  });

  it("announces a picked-up column by its header, not its key", async () => {
    const withKeys: ColumnChoice[] = [cols[0], { key: "assigned_driver", header: "Driver", hideable: true, visible: true }];
    render(<GridColumnsMenu tableKey="fleet" columns={withKeys} defaults={withKeys} widths={{}} />);
    fireEvent.click(screen.getByText("Columns"));
    const grip = screen.getByRole("button", { name: "Drag Driver" });
    act(() => grip.focus());
    fireEvent.keyDown(grip, { code: "Space", key: " " });
    await waitFor(() => expect(document.body.querySelector('[role="status"]')?.textContent).toContain("Driver"));
    expect(document.body.querySelector('[role="status"]')?.textContent).not.toContain("assigned_driver");
  });
});
