import type { ReactElement, ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { ActionError } from "@/lib/actions/action-error";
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
      <SortableRows
        ids={ids}
        roomId="room-1"
        labels={{ a: "1040", b: "1032", c: "1018" }}
        rows={Object.fromEntries(
          ids.map((id) => [
            id,
            <tr key={id} data-row-id={id}>
              <td>
                <RowDragHandle id={id} label={`unit ${id}`} />
              </td>
            </tr>,
          ]),
        )}
      />
    </table>
  );
}

describe("SortableRows", () => {
  it("drops by keyboard: Space, ArrowDown, Space calls placeBoardUnit after the next row", async () => {
    placeBoardUnit.mockResolvedValue(undefined);
    render(table());
    const handle = screen.getByRole("button", { name: "Drag unit a" });
    expect(handle).toHaveClass("max-md:size-11"); // 44×44 on a phone (docs/mobile.md)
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
    expect(refresh).toHaveBeenCalled();
    expect([...container.querySelectorAll("tr[data-row-id]")].map((r) => r.getAttribute("data-row-id"))).toEqual(["a", "b", "c"]);
  });

  async function dropFirstDown() {
    const handle = screen.getByRole("button", { name: "Drag unit a" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    fireEvent.keyDown(document, { code: "ArrowDown", key: "ArrowDown" });
    await tick();
    fireEvent.keyDown(document, { code: "Space", key: " " });
  }

  it("a drop on a truck that is gone says the board was reloaded and refreshes", async () => {
    placeBoardUnit.mockRejectedValue(new ActionError("not_found"));
    render(table());
    await dropFirstDown();
    expect((await screen.findByRole("alert")).textContent).toContain("The board changed and was reloaded.");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("invalid_input says the same, any other refusal keeps its own sentence and still refreshes", async () => {
    placeBoardUnit.mockRejectedValue(new ActionError("invalid_input"));
    const first = render(table());
    await dropFirstDown();
    expect((await screen.findByRole("alert")).textContent).toContain("The board changed and was reloaded.");
    first.unmount();
    refresh.mockReset();
    placeBoardUnit.mockRejectedValue(new ActionError("forbidden"));
    render(table());
    await dropFirstDown();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("The board changed");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("announces a pick-up by the unit number, not the id", async () => {
    render(table());
    const handle = screen.getByRole("button", { name: "Drag unit a" });
    act(() => handle.focus());
    fireEvent.keyDown(handle, { code: "Space", key: " " });
    await tick();
    // The live region has moved on from "Picked up" to "is in its own place" by now; both name the unit.
    await waitFor(() => expect(document.body.querySelector('[role="status"]')?.textContent).toMatch(/^1040 /));
  });

  it("shows every row when the server sends rows as lazy nodes", () => {
    // Flight sends a row that shares a prop with an earlier row (the Fleet board: the tag list in each row's tag
    // picker) as a lazy node. A lazy node has no key, so the rows must not be looked up by their React key.
    const lazy = (node: ReactElement): ReactNode => ({ $$typeof: Symbol.for("react.lazy"), _payload: node, _init: (n: ReactElement) => n }) as unknown as ReactNode;
    const ids = ["a", "b", "c"];
    const rows = Object.fromEntries(
      ids.map((id) => [
        id,
        lazy(
          <tr data-row-id={id}>
            <td>
              <RowDragHandle id={id} label={`unit ${id}`} />
            </td>
          </tr>,
        ),
      ]),
    );
    const { container } = render(
      <table>
        <SortableRows ids={ids} roomId="room-1" labels={{}} rows={rows} />
      </table>,
    );
    expect([...container.querySelectorAll("tr[data-row-id]")].map((r) => r.getAttribute("data-row-id"))).toEqual(["a", "b", "c"]);
  });

  it("renders the same aria-describedby on the server twice (the context has its own id)", () => {
    const describedBy = () => /aria-describedby="([^"]+)"/.exec(renderToString(table()))?.[1];
    const one = describedBy();
    const two = describedBy();
    expect(one).toBeTruthy();
    expect(one).toBe(two);
  });
});
