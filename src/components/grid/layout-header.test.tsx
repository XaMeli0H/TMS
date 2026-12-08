import { renderToString } from "react-dom/server";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
const saveTablePrefs = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTablePrefs: (...a: unknown[]) => saveTablePrefs(...a) }));

import { LayoutHeader, type LayoutColumn } from "./layout-header";

const cols: LayoutColumn[] = [
  { key: "truck", header: "Truck", pinned: true, sorted: null, width: 100 },
  { key: "status", header: "Status", sorted: null, sortHref: "/fleet?sort=status", width: 120 },
  { key: "driver", header: "Driver", sorted: null, width: 140 },
];

function tree(widths: Record<string, number> = {}) {
  return (
    <table>
      <colgroup>
        <col />
        <col />
        <col />
      </colgroup>
      <LayoutHeader tableKey="fleet" columns={cols} fullOrder={["truck", "status", "hid", "driver"]} hidden={["hid"]} widths={widths} />
    </table>
  );
}
function mount() {
  return render(tree());
}

beforeEach(() => {
  refresh.mockReset();
  saveTablePrefs.mockReset();
  saveTablePrefs.mockResolvedValue({ ok: true });
});

describe("LayoutHeader", () => {
  it("renders a resize handle and a drag handle per column, none to drag the pinned one", () => {
    mount();
    expect(screen.getByRole("separator", { name: "Resize Status" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Drag Status" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Drag Truck" })).toBeNull();
    expect(screen.getByRole("link", { name: "Status" }).getAttribute("href")).toBe("/fleet?sort=status");
  });

  it("names each column header by its header text alone, not by its drag and resize controls", () => {
    // A screen reader reads the column header's name with every cell of the column; the controls keep their own names.
    mount();
    expect(screen.getByRole("columnheader", { name: "Truck" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Driver" })).toBeTruthy();
  });

  it("ArrowRight widens the column by 16px and saves the full prefs once", async () => {
    mount();
    const sep = screen.getByRole("separator", { name: "Resize Status" });
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    fireEvent.blur(sep);
    await waitFor(() => expect(saveTablePrefs).toHaveBeenCalledTimes(1));
    expect(saveTablePrefs).toHaveBeenCalledWith("fleet", { order: ["truck", "status", "hid", "driver"], hidden: ["hid"], widths: { status: 136 } });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("ArrowLeft never goes under the minimum width", async () => {
    mount();
    const sep = screen.getByRole("separator", { name: "Resize Truck" });
    for (let i = 0; i < 10; i++) fireEvent.keyDown(sep, { key: "ArrowLeft" });
    fireEvent.blur(sep);
    await act(async () => {});
    const last = saveTablePrefs.mock.calls.at(-1)?.[1] as { widths: Record<string, number> };
    expect(last.widths.truck).toBeGreaterThanOrEqual(40);
  });

  it("a failed save shows a visible alert with Dismiss and puts the column's width back", async () => {
    saveTablePrefs.mockResolvedValue({ ok: false });
    const { container } = mount();
    const col = container.querySelectorAll("col")[1] as HTMLElement;
    const sep = screen.getByRole("separator", { name: "Resize Status" });
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(col.style.width).toBe("136px");
    expect(sep.getAttribute("aria-valuenow")).toBe("136");
    fireEvent.blur(sep);
    const alert = await screen.findByRole("alert");
    expect(sep.getAttribute("aria-valuenow")).toBe("120");
    expect(alert.textContent).toContain("Could not save column settings.");
    expect(alert.className).toContain("text-bad");
    expect(alert.className).not.toContain("sr-only");
    expect(col.style.width).toBe("120px");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the focusable separator reports its width and limits", () => {
    mount();
    const sep = screen.getByRole("separator", { name: "Resize Status" });
    expect(sep.getAttribute("aria-valuenow")).toBe("120");
    expect(sep.getAttribute("aria-valuemin")).toBe("40");
    expect(sep.getAttribute("aria-valuemax")).toBe("1000");
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(sep.getAttribute("aria-valuenow")).toBe("136");
  });

  it("renders the same aria-describedby on the server twice", () => {
    const describedBy = () => /aria-describedby="([^"]+)"/.exec(renderToString(tree()))?.[1];
    const one = describedBy();
    expect(one).toBeTruthy();
    expect(one).toBe(describedBy());
  });

  it("announces a picked-up column by its header text", async () => {
    mount();
    const grip = screen.getByRole("button", { name: "Drag Status" });
    act(() => grip.focus());
    fireEvent.keyDown(grip, { code: "Space", key: " " });
    await waitFor(() => expect(document.body.querySelector('[role="status"]')?.textContent).toMatch(/Status/));
    expect(document.body.querySelector('[role="status"]')?.textContent).not.toContain("status is");
  });

  it("keeps a step that a stale refresh would have undone while a save is pending", async () => {
    let release: (v: { ok: boolean }) => void = () => {};
    saveTablePrefs.mockImplementation(() => new Promise((r) => (release = r)));
    const { rerender } = mount();
    const sep = () => screen.getByRole("separator", { name: "Resize Status" });
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(sep(), { key: "ArrowRight" });
      fireEvent.blur(sep());
    }
    // The first save's refresh lands with its width while the others are still on their way.
    rerender(tree({ status: 136 }));
    fireEvent.keyDown(sep(), { key: "ArrowRight" });
    fireEvent.blur(sep());
    const widths = saveTablePrefs.mock.calls.map((c) => (c[1] as { widths: Record<string, number> }).widths.status);
    expect(widths).toEqual([136, 152, 168, 184]);
    await act(async () => release({ ok: true }));
  });

  describe("keyboard resize saves once after the presses stop", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("updates the width on every press and saves once after the pause", async () => {
      mount();
      const sep = screen.getByRole("separator", { name: "Resize Status" });
      for (let i = 0; i < 5; i++) fireEvent.keyDown(sep, { key: "ArrowRight" });
      expect(sep.getAttribute("aria-valuenow")).toBe("200");
      expect(saveTablePrefs).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      expect(saveTablePrefs).not.toHaveBeenCalled();
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(saveTablePrefs).toHaveBeenCalledTimes(1);
      expect(saveTablePrefs).toHaveBeenCalledWith("fleet", { order: ["truck", "status", "hid", "driver"], hidden: ["hid"], widths: { status: 200 } });
    });

    it("saves a pending width at once on blur, and only once", async () => {
      mount();
      const sep = screen.getByRole("separator", { name: "Resize Status" });
      fireEvent.keyDown(sep, { key: "ArrowRight" });
      fireEvent.keyDown(sep, { key: "ArrowRight" });
      await act(async () => {
        fireEvent.blur(sep);
      });
      expect(saveTablePrefs).toHaveBeenCalledTimes(1);
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(saveTablePrefs).toHaveBeenCalledTimes(1);
    });

    it("saves a pending width when the header unmounts", async () => {
      const { unmount } = mount();
      fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Status" }), { key: "ArrowRight" });
      await act(async () => {
        unmount();
      });
      expect(saveTablePrefs).toHaveBeenCalledTimes(1);
    });

    // A reload, a closed tab or a typed address unloads the page without unmounting the header or blurring the
    // handle: before the fix the waiting width died with its timer (the e2e reload 0.15 s after the last press).
    it.each(["beforeunload", "pagehide"])("saves a pending width at once when the page goes away (%s), and only once", async (type) => {
      mount();
      fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Status" }), { key: "ArrowRight" });
      expect(saveTablePrefs).not.toHaveBeenCalled();
      await act(async () => {
        window.dispatchEvent(new Event(type));
      });
      expect(saveTablePrefs).toHaveBeenCalledTimes(1);
      expect(saveTablePrefs).toHaveBeenCalledWith("fleet", { order: ["truck", "status", "hid", "driver"], hidden: ["hid"], widths: { status: 136 } });
      await act(async () => {
        window.dispatchEvent(new Event("pagehide"));
        vi.advanceTimersByTime(1000);
      });
      expect(saveTablePrefs).toHaveBeenCalledTimes(1);
    });
  });
});
