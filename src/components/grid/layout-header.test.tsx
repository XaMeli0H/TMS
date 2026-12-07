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

function mount() {
  return render(
    <table>
      <colgroup>
        <col />
        <col />
        <col />
      </colgroup>
      <LayoutHeader tableKey="fleet" columns={cols} fullOrder={["truck", "status", "hid", "driver"]} hidden={["hid"]} widths={{}} />
    </table>,
  );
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

  it("ArrowRight widens the column by 16px and saves the full prefs once", async () => {
    mount();
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize Status" }), { key: "ArrowRight" });
    await waitFor(() => expect(saveTablePrefs).toHaveBeenCalledTimes(1));
    expect(saveTablePrefs).toHaveBeenCalledWith("fleet", { order: ["truck", "status", "hid", "driver"], hidden: ["hid"], widths: { status: 136 } });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("ArrowLeft never goes under the minimum width", async () => {
    mount();
    const sep = screen.getByRole("separator", { name: "Resize Truck" });
    for (let i = 0; i < 10; i++) fireEvent.keyDown(sep, { key: "ArrowLeft" });
    await act(async () => {});
    const last = saveTablePrefs.mock.calls.at(-1)?.[1] as { widths: Record<string, number> };
    expect(last.widths.truck).toBeGreaterThanOrEqual(40);
  });
});
