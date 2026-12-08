import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { unhookTrailer } from "@/lib/actions/trailer-hooks";
import { periodLabel } from "@/lib/equipment/assignments";
import { errorMessage } from "@/lib/errors/messages";
import type { HookRow } from "@/lib/fleet/hooks";

vi.mock("@/lib/actions/trailer-hooks", () => ({ unhookTrailer: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { HookSection } from "./hook-section";

const TZ = "America/Chicago";
const row = (n: number, over: Partial<HookRow> = {}): HookRow => ({
  id: `h${n}`,
  truck_id: "k1",
  truck_unit: "1041",
  trailer_id: `r${n}`,
  trailer_unit: `T-${n}`,
  started_at: `2026-03-${String(n).padStart(2, "0")}T15:00:00Z`,
  ended_at: `2026-04-${String(n).padStart(2, "0")}T15:00:00Z`,
  note: null,
  ...over,
});
const open = row(1, { ended_at: null, note: "Shared with Ana" });

type Props = Parameters<typeof HookSection>[0];
const base: Props = { side: "truck", current: null, history: [], canEdit: true, canOpenTrucks: true, canOpenTrailers: true, hookHref: "/trucks?id=k1&hook=1", returnTo: "/trucks?id=k1", tz: TZ };

beforeEach(() => vi.mocked(unhookTrailer).mockClear());

describe("HookSection", () => {
  it("shows the empty words per side", () => {
    const { unmount } = render(<HookSection {...base} canEdit={false} />);
    expect(screen.getByText("No trailer hooked")).toBeTruthy();
    unmount();
    render(<HookSection {...base} side="trailer" canEdit={false} />);
    expect(screen.getByText("Not hooked to a truck")).toBeTruthy();
  });

  it("shows the current hook as a link with its date and note", () => {
    const { unmount } = render(<HookSection {...base} current={open} canEdit={false} />);
    expect(screen.getByRole("link", { name: "Trailer T-1" }).getAttribute("href")).toBe("/trailers?id=r1");
    expect(screen.getByText(/since Mar 1, 2026/)).toBeTruthy();
    expect(screen.getByText("Shared with Ana")).toBeTruthy();
    unmount();
    render(<HookSection {...base} side="trailer" current={open} canEdit={false} />);
    expect(screen.getByRole("link", { name: "Truck 1041" }).getAttribute("href")).toBe("/trucks?id=k1");
  });

  it("renders no controls without edit rights", () => {
    render(<HookSection {...base} current={open} canEdit={false} />);
    expect(screen.queryByRole("link", { name: /Hook|Change/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Unhook/ })).toBeNull();
  });

  it("offers the Hook link when there is no hook", () => {
    const { unmount } = render(<HookSection {...base} />);
    expect(screen.getByRole("link", { name: "Hook trailer" }).getAttribute("href")).toBe("/trucks?id=k1&hook=1");
    expect(screen.queryByRole("button", { name: /Unhook/ })).toBeNull();
    unmount();
    render(<HookSection {...base} side="trailer" />);
    expect(screen.getByRole("link", { name: "Hook to truck" }).getAttribute("href")).toBe("/trucks?id=k1&hook=1");
  });

  it("offers Change and Unhook for a hook, and Unhook posts the hook id", async () => {
    render(<HookSection {...base} current={open} />);
    expect(screen.getByRole("link", { name: "Change trailer" }).getAttribute("href")).toBe("/trucks?id=k1&hook=1");
    fireEvent.click(screen.getByRole("button", { name: /Unhook/ }));
    await waitFor(() => expect(unhookTrailer).toHaveBeenCalledTimes(1));
    const form = vi.mocked(unhookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("hook_id")).toBe("h1");
    expect(form.get("returnTo")).toBe("/trucks?id=k1");
  });

  it("shows an Unhook error", async () => {
    vi.mocked(unhookTrailer).mockResolvedValueOnce({ error: "trailer_taken" });
    render(<HookSection {...base} current={open} />);
    fireEvent.click(screen.getByRole("button", { name: /Unhook/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(errorMessage("trailer_taken"));
  });

  it("lists history without the current row, capped at 10", () => {
    const history = [open, ...Array.from({ length: 12 }, (_, i) => row(i + 2))];
    render(<HookSection {...base} current={open} history={history} canEdit={false} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(10);
    expect(screen.getAllByRole("link", { name: "Trailer T-1" })).toHaveLength(1);
    expect(items[0].textContent).toContain(periodLabel(history[1], TZ));
    expect(screen.queryByRole("link", { name: "Trailer T-12" })).toBeNull();
  });

  it("shows no history list when there is none", () => {
    render(<HookSection {...base} current={open} history={[open]} />);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("names the Change link and the Unhook button by side", () => {
    const { unmount } = render(<HookSection {...base} current={open} />);
    expect(screen.getByRole("button", { name: "Unhook trailer T-1" })).toBeTruthy();
    unmount();
    render(<HookSection {...base} side="trailer" current={open} hookHref="/trailers?id=r1&hook=1" />);
    expect(screen.getByRole("link", { name: "Change truck" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unhook from truck 1041" })).toBeTruthy();
  });

  it("renders plain text for a unit the user cannot open", () => {
    const history = [open, row(2)];
    const { unmount } = render(<HookSection {...base} current={open} history={history} canEdit={false} canOpenTrailers={false} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Trailer T-1")).toBeTruthy();
    expect(screen.getByText("Trailer T-2")).toBeTruthy();
    unmount();
    // Access to trucks does not open trailers, and the reverse.
    const { unmount: u2 } = render(<HookSection {...base} current={open} canEdit={false} canOpenTrucks={false} />);
    expect(screen.getByRole("link", { name: "Trailer T-1" })).toBeTruthy();
    u2();
    render(<HookSection {...base} side="trailer" current={open} canEdit={false} canOpenTrucks={false} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Truck 1041")).toBeTruthy();
  });

  it("links the trailer side's history to /trucks?id=", () => {
    const history = [open, row(2, { truck_id: "k7", truck_unit: "1070" })];
    render(<HookSection {...base} side="trailer" current={open} history={history} canEdit={false} />);
    expect(screen.getByRole("link", { name: "Truck 1070" }).getAttribute("href")).toBe("/trucks?id=k7");
  });

  it("renders no heading (the card puts its own title above)", () => {
    render(<HookSection {...base} current={open} history={[open, row(2)]} />);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("shows the Chicago day for a timestamp just after midnight UTC", () => {
    const late = row(5, { started_at: "2026-03-02T03:00:00Z", ended_at: "2026-04-02T03:00:00Z" });
    const cur = row(1, { ended_at: null, started_at: "2026-03-02T03:00:00Z" });
    render(<HookSection {...base} current={cur} history={[cur, late]} canEdit={false} />);
    expect(screen.getByText(/since Mar 1, 2026/)).toBeTruthy();
    expect(screen.getByText("Mar 1, 2026 – Apr 1, 2026")).toBeTruthy();
  });

  it("disables Unhook while the action is pending", async () => {
    let finish: (v: object) => void = () => {};
    vi.mocked(unhookTrailer).mockImplementationOnce(() => new Promise((r) => (finish = r)));
    render(<HookSection {...base} current={open} />);
    const button = screen.getByRole("button", { name: /Unhook/ });
    expect(button.hasAttribute("disabled")).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("button", { name: /Unhook/ }).hasAttribute("disabled")).toBe(true));
    finish({});
    await waitFor(() => expect(screen.getByRole("button", { name: /Unhook/ }).hasAttribute("disabled")).toBe(false));
  });
});
