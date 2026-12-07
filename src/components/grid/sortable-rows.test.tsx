import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
const placeBoardUnit = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/actions/fleet-board", () => ({ placeBoardUnit: (...a: unknown[]) => placeBoardUnit(...a) }));

import { RowDragHandle, SortableRows } from "./sortable-rows";

// jsdom has no layout: give every row a box so the keyboard sensor can find the next row.
beforeEach(() => {
  refresh.mockReset();
  placeBoardUnit.mockReset();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const row = this.closest("tr")?.getAttribute("data-row-id");
    const top = row === "a" ? 0 : row === "b" ? 40 : row === "c" ? 80 : 0;
    return { x: 0, y: top, top, left: 0, right: 200, bottom: top + 40, width: 200, height: 40, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => vi.restoreAllMocks());

const tick = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

function table(ids = ["a", "b", "c"]) {
  return (
    <table>
      <SortableRows ids={ids} roomId="room-1">
        {ids.map((id) => (
          <tr key={id} data-row-id={id}>
            <td>
              <RowDragHandle id={id} label={`unit ${id}`} />
            </td>
          </tr>
        ))}
      </SortableRows>
    </table>
  );
}

describe("SortableRows", () => {
  it("drops by keyboard: Space, ArrowDown, Space calls placeBoardUnit after the next row", async () => {
    placeBoardUnit.mockResolvedValue(undefined);
    render(table());
    const handle = screen.getByRole("button", { name: "Drag unit a" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" });
    await tick();
    fireEvent.keyDown(document, { code: "Space", key: " " });
    await waitFor(() => expect(placeBoardUnit).toHaveBeenCalledWith("room-1", "a", "b", true));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("shows the refusal and reverts the order", async () => {
    placeBoardUnit.mockRejectedValue(new Error("x"));
    const { container } = render(table());
    const handle = screen.getByRole("button", { name: "Drag unit a" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" });
    await tick();
    fireEvent.keyDown(document, { code: "Space", key: " " });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
    expect([...container.querySelectorAll("tr[data-row-id]")].map((r) => r.getAttribute("data-row-id"))).toEqual(["a", "b", "c"]);
  });
});
