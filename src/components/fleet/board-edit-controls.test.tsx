import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
const setBoardHidden = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/actions/fleet-board", () => ({
  setBoardHidden: (...a: unknown[]) => setBoardHidden(...a),
}));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));

import { BoardEditControls } from "./board-edit-controls";

const base = { id: "t1", label: "2611", hidden: false, byHand: false, boardOrder: true };

beforeEach(() => {
  refresh.mockReset();
  setBoardHidden.mockReset();
});

describe("BoardEditControls", () => {
  it("shows a drag handle in board order and no arrow buttons", () => {
    render(<BoardEditControls {...base} />);
    expect(screen.getByRole("button", { name: "Drag 2611" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Move to top" })).toBeNull();
  });

  it("shows no handle outside the board order", () => {
    render(<BoardEditControls {...base} boardOrder={false} />);
    expect(screen.queryByRole("button", { name: "Drag 2611" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hide from board" })).toBeTruthy();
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
    setBoardHidden.mockRejectedValue(new Error("x"));
    render(<BoardEditControls {...base} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide from board" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("the refusal opens over the page, not inside the cell, and a press outside puts it away", async () => {
    setBoardHidden.mockRejectedValue(new Error("x"));
    render(
      <>
        <BoardEditControls {...base} />
        <button type="button">Elsewhere</button>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide from board" }));
    expect((await screen.findByRole("alert")).className).toMatch(/(^| )fixed( |$)/);
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    fireEvent.pointerDown(elsewhere);
    fireEvent.mouseDown(elsewhere);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
