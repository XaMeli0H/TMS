import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
const setBoardHidden = vi.fn();
const moveBoardUnit = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/actions/fleet-board", () => ({
  setBoardHidden: (...a: unknown[]) => setBoardHidden(...a),
  moveBoardUnit: (...a: unknown[]) => moveBoardUnit(...a),
}));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));

import { BoardEditControls } from "./board-edit-controls";

const base = { id: "t1", hidden: false, byHand: false, boardOrder: true };

beforeEach(() => {
  refresh.mockReset();
  setBoardHidden.mockReset();
  moveBoardUnit.mockReset();
});

describe("BoardEditControls", () => {
  it("shows no order buttons outside the board order", () => {
    render(<BoardEditControls {...base} boardOrder={false} />);
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move down" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move to top" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide from board" })).toBeTruthy();
  });

  it("offers the three moves in board order and calls the action", async () => {
    moveBoardUnit.mockResolvedValue(undefined);
    render(<BoardEditControls {...base} />);
    fireEvent.click(screen.getByRole("button", { name: "Move to top" }));
    await waitFor(() => expect(moveBoardUnit).toHaveBeenCalledWith("room-1", "t1", "top"));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Move up" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Move down" })).toBeTruthy();
  });

  it("the eye toggles by the current state", async () => {
    setBoardHidden.mockResolvedValue(undefined);
    render(<BoardEditControls {...base} hidden />);
    fireEvent.click(screen.getByRole("button", { name: "Show on board" }));
    await waitFor(() => expect(setBoardHidden).toHaveBeenCalledWith("room-1", "t1", false));
  });

  it("Follow status appears only for a hand choice and clears it", async () => {
    setBoardHidden.mockResolvedValue(undefined);
    const { rerender } = render(<BoardEditControls {...base} />);
    expect(screen.queryByRole("button", { name: "Follow status" })).toBeNull();
    rerender(<BoardEditControls {...base} byHand />);
    fireEvent.click(screen.getByRole("button", { name: "Follow status" }));
    await waitFor(() => expect(setBoardHidden).toHaveBeenCalledWith("room-1", "t1", null));
  });

  it("shows a refusal inline", async () => {
    moveBoardUnit.mockRejectedValue(new Error("x"));
    render(<BoardEditControls {...base} />);
    fireEvent.click(screen.getByRole("button", { name: "Move up" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
