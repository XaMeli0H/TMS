import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const setStatusMany = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "11111111-1111-4111-8111-111111111111" }));
vi.mock("@/lib/actions/record-status", () => ({ setStatusMany: (...a: unknown[]) => setStatusMany(...a) }));

import { GridSelection, RowCheck, SelectionBar } from "@/components/grid/grid-selection";
import { TRUCK_STATUSES } from "@/lib/trucks/model";
import { BulkStatusBar } from "./bulk-status-bar";

const page = (rows: string[]) => (
  <GridSelection rowIds={rows}>
    <SelectionBar>
      <BulkStatusBar entity="trucks" options={TRUCK_STATUSES} />
    </SelectionBar>
    {rows.map((id) => (
      <RowCheck key={id} id={id} label={id} order={rows} />
    ))}
  </GridSelection>
);

async function setBoth() {
  const view = render(page(["a", "b", "c"]));
  for (const id of ["a", "b"]) fireEvent.click(screen.getByRole("checkbox", { name: `Select ${id}` }));
  fireEvent.click(screen.getByRole("button", { name: /Set status/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Out of service" }));
  await screen.findByText(/2 trucks/);
  return view;
}

describe("the bulk status result", () => {
  it("stays after the changed rows leave the list, until Dismiss", async () => {
    setStatusMany.mockResolvedValue({ changed: 2, skipped: [] });
    const { rerender } = await setBoth();
    rerender(page(["c"]));
    expect(screen.getByRole("status")).toHaveTextContent("2 trucks set to Out of service");
    expect(screen.queryByRole("button", { name: /Set status/ })).toBeNull();
    expect(screen.queryByText("0 selected")).toBeNull();
    rerender(page([]));
    expect(screen.getByRole("status")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("toolbar")).toBeNull();
  });
  it("leaves with Clear", async () => {
    setStatusMany.mockResolvedValue({ changed: 2, skipped: [] });
    await setBoth();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("toolbar")).toBeNull();
  });
});
