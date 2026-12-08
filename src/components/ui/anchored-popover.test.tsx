import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { AnchoredPopover, placeAnchored } from "./anchored-popover";

const view = { width: 1000, height: 800 };

describe("placeAnchored", () => {
  it("opens under the anchor when there is room", () => {
    expect(placeAnchored({ top: 100, bottom: 120, left: 50 }, { width: 160, height: 200 }, view)).toEqual({ top: 124, left: 50 });
  });

  it("opens above the anchor when it fits only there", () => {
    expect(placeAnchored({ top: 700, bottom: 720, left: 50 }, { width: 160, height: 200 }, view)).toEqual({ top: 496, left: 50 });
  });

  it("stays under the anchor when it fits on neither side", () => {
    expect(placeAnchored({ top: 100, bottom: 120, left: 50 }, { width: 160, height: 900 }, view)).toEqual({ top: 124, left: 50 });
  });

  it("keeps 8px inside the viewport's left and right edges", () => {
    expect(placeAnchored({ top: 100, bottom: 120, left: 950 }, { width: 160, height: 100 }, view).left).toBe(832);
    expect(placeAnchored({ top: 100, bottom: 120, left: -20 }, { width: 160, height: 100 }, view).left).toBe(8);
  });
});

function Harness({ onClose }: { onClose: () => void }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <div>
      <button type="button" ref={setAnchor}>
        Status
      </button>
      <button type="button">Elsewhere</button>
      {anchor ? (
        <AnchoredPopover anchor={anchor} onClose={onClose} role="menu" className="border border-line bg-raised px-0 py-1 text-text">
          <button type="button" role="menuitem">
            Inactive
          </button>
        </AnchoredPopover>
      ) : null}
    </div>
  );
}

const rect = (top: number, left: number) => ({ top, bottom: top + 20, left, right: left + 100, width: 100, height: 20, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AnchoredPopover", () => {
  it("is a fixed box placed from the anchor's rect, so no clipping cell around it cuts it off", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(rect(100, 40));
    render(<Harness onClose={() => {}} />);
    const menu = screen.getByRole("menu");
    expect(menu.className).toMatch(/(^| )fixed( |$)/);
    expect(menu.style.top).toBe("124px");
    expect(menu.style.left).toBe("40px");
  });

  it("opens in the top layer where the browser has one", () => {
    const show = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "showPopover", { value: show, configurable: true });
    Object.defineProperty(HTMLElement.prototype, "hidePopover", { value: vi.fn(), configurable: true });
    try {
      render(<Harness onClose={() => {}} />);
      // jsdom draws a [popover] that the stub never really opened as display: none.
      expect(screen.getByRole("menu", { hidden: true }).getAttribute("popover")).toBe("manual");
      expect(show).toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover;
      delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover;
    }
  });

  it("Escape closes it and gives focus back to the anchor", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const item = screen.getByRole("menuitem", { name: "Inactive" });
    item.focus();
    fireEvent.keyDown(item, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Status" }));
  });

  it("a press outside closes it; a press on the anchor or inside it does not", () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Status" }));
    fireEvent.pointerDown(screen.getByRole("menuitem", { name: "Inactive" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
