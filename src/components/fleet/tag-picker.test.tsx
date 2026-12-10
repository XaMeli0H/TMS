import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ActionError } from "@/lib/actions/action-error";

const refresh = vi.fn();
const setTruckTags = vi.fn();
const createTruckTag = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/shell/room-scope", () => ({ useRoomId: () => "room-1" }));
vi.mock("@/lib/actions/fleet-tags", () => ({
  setTruckTags: (...a: unknown[]) => setTruckTags(...a),
  createTruckTag: (...a: unknown[]) => createTruckTag(...a),
}));

import { TagPicker } from "./tag-picker";

const tags = [
  { id: "a", name: "Reefer", color: "blue" as const },
  { id: "b", name: "Local", color: "red" as const },
];

it("the + button is 44×44 on a phone", () => {
  render(<TagPicker truckId="t1" unit="1041" tags={tags} selected={[]} />);
  expect(screen.getByRole("button", { name: "Edit tags of 1041" })).toHaveClass("max-md:size-11");
});

function open(selected = ["a", "b"]) {
  render(<TagPicker truckId="t1" unit="1041" tags={tags} selected={selected} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit tags of 1041" }));
}

beforeEach(() => {
  refresh.mockReset();
  setTruckTags.mockReset();
  createTruckTag.mockReset();
});

describe("TagPicker", () => {
  it("shows the truck's tags checked and saves the remaining ones", async () => {
    setTruckTags.mockResolvedValue(undefined);
    open();
    expect((screen.getByRole("checkbox", { name: "Reefer" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Local" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Local" }));
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));
    await waitFor(() => expect(setTruckTags).toHaveBeenCalledWith("room-1", "t1", ["a"]));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("a new tag with an empty name shows a field error and makes no call", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    expect(await screen.findByText("Enter a tag name")).toBeTruthy();
    expect(createTruckTag).not.toHaveBeenCalled();
  });

  it("offers the nine colours as radio buttons named by colour", () => {
    open();
    const names = screen.getAllByRole("radio").map((r) => r.getAttribute("aria-label"));
    expect(names).toEqual(["Blue", "Teal", "Green", "Yellow", "Orange", "Red", "Pink", "Violet", "Gray"]);
  });

  it("creates a tag with the chosen colour", async () => {
    createTruckTag.mockResolvedValue({ id: "n" });
    open();
    fireEvent.change(screen.getByLabelText("Tag name"), { target: { value: "  Hazmat " } });
    fireEvent.click(screen.getByRole("radio", { name: "Pink" }));
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await waitFor(() => expect(createTruckTag).toHaveBeenCalledWith("room-1", "Hazmat", "pink"));
  });

  it("tag_name_taken shows its sentence in the form", async () => {
    createTruckTag.mockRejectedValue(new ActionError("tag_name_taken"));
    open();
    fireEvent.change(screen.getByLabelText("Tag name"), { target: { value: "Reefer" } });
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    expect(await screen.findByText("A tag with this name already exists.")).toBeTruthy();
  });

  it("a refused guard stays in the form", async () => {
    setTruckTags.mockRejectedValue(new ActionError("forbidden"));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  // React resets a form after its action: a failed answer carries what was posted, so the fields show it again.
  it("keeps the typed name and colour when the new tag is refused", async () => {
    createTruckTag.mockRejectedValue(new ActionError("tag_name_taken"));
    open();
    fireEvent.change(screen.getByLabelText("Tag name"), { target: { value: "Reefer" } });
    fireEvent.click(screen.getByRole("radio", { name: "Pink" }));
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await screen.findByText("A tag with this name already exists.");
    expect((screen.getByLabelText("Tag name") as HTMLInputElement).value).toBe("Reefer");
    expect((screen.getByRole("radio", { name: "Pink" }) as HTMLInputElement).checked).toBe(true);
  });

  it("keeps the ticks when a save is refused", async () => {
    setTruckTags.mockRejectedValue(new ActionError("forbidden"));
    open(["a", "b"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Local" }));
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("checkbox", { name: "Reefer" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Local" }) as HTMLInputElement).checked).toBe(false);
  });

  it("keeps the ticks when a save fails", async () => {
    setTruckTags.mockRejectedValue(new ActionError("save_failed"));
    open(["a"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Local" }));
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("checkbox", { name: "Local" }) as HTMLInputElement).checked).toBe(true);
  });

  describe("position and closing", () => {
    const realRect = HTMLElement.prototype.getBoundingClientRect;
    const realHeight = window.innerHeight;
    const realWidth = window.innerWidth;
    let buttonRect: { top: number; bottom: number; left: number };
    let popoverHeight = 300;
    beforeEach(() => {
      buttonRect = { top: 100, bottom: 124, left: 50 };
      popoverHeight = 300;
      Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
      Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
      HTMLElement.prototype.getBoundingClientRect = function () {
        const dialog = this.getAttribute("role") === "dialog";
        const r = dialog ? { top: 0, bottom: popoverHeight, left: 0, right: 288, width: 288, height: popoverHeight } : { ...buttonRect, right: buttonRect.left + 20, width: 20, height: buttonRect.bottom - buttonRect.top };
        return { x: r.left, y: r.top, toJSON() {}, ...r } as DOMRect;
      };
    });
    afterEach(() => {
      HTMLElement.prototype.getBoundingClientRect = realRect;
      Object.defineProperty(window, "innerHeight", { value: realHeight, configurable: true });
      Object.defineProperty(window, "innerWidth", { value: realWidth, configurable: true });
    });
    const popover = () => screen.getByRole("dialog", { name: "Tags of 1041" });

    it("opens below the button when there is room", () => {
      open();
      expect(popover().style.top).toBe("128px");
      expect(popover().style.left).toBe("50px");
    });

    it("opens above the button when it would overflow the bottom of the window", () => {
      buttonRect = { top: 700, bottom: 724, left: 50 };
      open();
      expect(popover().style.top).toBe("396px");
    });

    it("is clamped inside the window with 8px margins", () => {
      buttonRect = { top: 2, bottom: 780, left: 1190 };
      open();
      const top = parseFloat(popover().style.top);
      expect(top).toBeGreaterThanOrEqual(8);
      expect(top + 300).toBeLessThanOrEqual(800 - 8);
      expect(popover().style.left).toBe("904px");
    });

    it("closes on a scroll anywhere, but not on a scroll inside the popover", () => {
      open();
      fireEvent.scroll(popover());
      expect(screen.queryByRole("dialog")).not.toBeNull();
      const outside = document.createElement("div");
      document.body.appendChild(outside);
      fireEvent.scroll(outside);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("keeps the popover open on a scroll while focus is inside it, and closes on one with focus outside", () => {
      open();
      const outside = document.createElement("div");
      document.body.appendChild(outside);
      screen.getByLabelText("Tag name").focus();
      fireEvent.scroll(outside);
      expect(screen.queryByRole("dialog")).not.toBeNull();
      screen.getByRole("button", { name: "Edit tags of 1041" }).focus();
      fireEvent.scroll(outside);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("places the popover again when it grows (ResizeObserver)", () => {
      const callbacks: (() => void)[] = [];
      const disconnect = vi.fn();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(cb: () => void) {
            callbacks.push(cb);
          }
          observe() {}
          unobserve() {}
          disconnect = disconnect;
        },
      );
      try {
        buttonRect = { top: 400, bottom: 424, left: 50 };
        open();
        expect(popover().style.top).toBe("428px");
        popoverHeight = 500;
        act(() => callbacks.forEach((cb) => cb()));
        expect(popover().style.top).toBe("8px");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("closes on a pointerdown outside, stays open on one inside or on its button", () => {
      open();
      fireEvent.pointerDown(popover());
      fireEvent.pointerDown(screen.getByRole("button", { name: "Edit tags of 1041" }));
      expect(screen.queryByRole("dialog")).not.toBeNull();
      fireEvent.pointerDown(document.body);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("still closes on Escape and returns focus to the button", () => {
      open();
      fireEvent.keyDown(popover(), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit tags of 1041" }));
    });
  });
});
