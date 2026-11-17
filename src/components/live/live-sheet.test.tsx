import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LIVE_FOCUS_EVENT } from "./events";
import { PHONE_QUERY } from "@/components/ui/phone-sheet";
import { LiveSheetFrame, loadIdOf, mapViewHref } from "./live-sheet";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }));

/** jsdom has no matchMedia: answer the phone query as `phone` says. */
function widthIs(phone: boolean) {
  window.matchMedia = ((q: string) => ({ matches: phone && q === PHONE_QUERY, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
}

function show(initialSnap?: "peek" | "half" | "full") {
  return render(
    <LiveSheetFrame
      initialSnap={initialSnap}
      list={
        <div>
          <h2>Active loads</h2>
          <a data-live-item="" href="/live?id=L1&layer=loads">
            Load one
          </a>
          <a data-free-truck="" href="/live?layer=free&truck=T1">
            Truck one
          </a>
        </div>
      }
      map={<div data-testid="map" />}
    />,
  );
}

const frame = () => document.querySelector("[data-live-frame]")!;

afterEach(() => {
  push.mockReset();
});

describe("LiveSheetFrame", () => {
  it("builds the phone's map view of a list link", () => {
    expect(mapViewHref("/live?id=L1&layer=free")).toBe("/live?id=L1&layer=free&view=map");
    expect(loadIdOf("/live?id=L1")).toBe("L1");
    expect(loadIdOf("/live?layer=free")).toBeNull();
  });

  it("opens at half; the handle is a button that cycles the heights and names its next move", () => {
    widthIs(true);
    show();
    expect(frame()).toHaveAttribute("data-snap", "half");
    const handle = screen.getByRole("button", { name: "Show the whole list" });
    fireEvent.click(handle);
    expect(frame()).toHaveAttribute("data-snap", "full");
    expect(handle).toHaveAccessibleName("Lower the list");
    fireEvent.click(handle);
    expect(frame()).toHaveAttribute("data-snap", "peek");
    fireEvent.click(handle);
    expect(frame()).toHaveAttribute("data-snap", "half");
  });

  it("on a phone a load chosen in the list is shown on the map: peek, view=map, the map told to centre", () => {
    widthIs(true);
    show("full");
    const focus = vi.fn();
    window.addEventListener(LIVE_FOCUS_EVENT, focus);
    fireEvent.click(screen.getByText("Load one"));
    window.removeEventListener(LIVE_FOCUS_EVENT, focus);
    expect(push).toHaveBeenCalledWith("/live?id=L1&layer=loads&view=map", { scroll: false });
    expect(frame()).toHaveAttribute("data-snap", "peek");
    expect((focus.mock.calls[0][0] as CustomEvent).detail).toEqual({ loadId: "L1" });
  });

  it("on a phone a truck chosen in the list keeps its own link and drops the sheet to peek", () => {
    widthIs(true);
    show("full");
    const link = screen.getByText("Truck one");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      link.dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(false);
    expect(push).not.toHaveBeenCalled();
    expect(frame()).toHaveAttribute("data-snap", "peek");
  });

  it("on a desktop a click in the list is left to the link", () => {
    widthIs(false);
    show();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      screen.getByText("Load one").dispatchEvent(click);
    });
    expect(click.defaultPrevented).toBe(false);
    expect(push).not.toHaveBeenCalled();
    expect(frame()).toHaveAttribute("data-snap", "half");
  });

  it("a drag of the handle moves the sheet and settles on the nearest height; a drag is not a tap", () => {
    widthIs(true);
    show("peek");
    Object.defineProperty(frame(), "clientHeight", { configurable: true, value: 600 });
    const handle = screen.getByRole("button", { name: "Show the list" });
    fireEvent.pointerDown(handle, { button: 0, clientY: 560, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 400, pointerId: 1, timeStamp: 1000 });
    fireEvent.pointerMove(handle, { clientY: 300, pointerId: 1, timeStamp: 2000 });
    expect(frame()).toHaveAttribute("data-dragging");
    expect((frame() as HTMLElement).style.getPropertyValue("--sheet-h")).toBe("312px");
    fireEvent.pointerUp(handle, { clientY: 300, pointerId: 1, timeStamp: 3000 });
    fireEvent.click(handle);
    expect(frame()).not.toHaveAttribute("data-dragging");
    expect((frame() as HTMLElement).style.getPropertyValue("--sheet-h")).toBe("");
    expect(frame()).toHaveAttribute("data-snap", "half");
  });
});
