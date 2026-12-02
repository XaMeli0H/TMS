import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROOM = "11111111-1111-4111-8111-111111111111";
const refresh = vi.fn();
const clear = vi.fn();
const setStatusMany = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => ROOM }));
vi.mock("@/components/grid/grid-selection", () => ({ useGridSelection: () => ({ ids: ["a", "b"], clear, hold: vi.fn() }) }));
vi.mock("@/lib/actions/record-status", () => ({ setStatusMany: (...a: unknown[]) => setStatusMany(...a) }));

import { TRUCK_STATUSES } from "@/lib/trucks/model";
import { BulkStatusBar } from "./bulk-status-bar";

beforeEach(() => {
  vi.clearAllMocks();
  setStatusMany.mockResolvedValue({ changed: 2, skipped: [] });
});

describe("BulkStatusBar", () => {
  it("offers Set status and sends the selected ids with the chosen status", async () => {
    render(<BulkStatusBar entity="trucks" options={TRUCK_STATUSES} />);
    fireEvent.click(screen.getByRole("button", { name: /Set status/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Inactive" }));
    await waitFor(() => expect(setStatusMany).toHaveBeenCalledWith("trucks", ROOM, ["a", "b"], "inactive"));
    expect(await screen.findByRole("status")).toHaveTextContent("2 trucks set to Inactive");
    expect(refresh).toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(clear).toHaveBeenCalled();
  });
});
