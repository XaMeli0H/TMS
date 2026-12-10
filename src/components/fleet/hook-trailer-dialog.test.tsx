import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { hookTrailer } from "@/lib/actions/trailer-hooks";

vi.mock("@/lib/actions/trailer-hooks", () => ({ hookTrailer: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { HookTrailerDialog, type TrailerOption } from "./hook-trailer-dialog";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const options: TrailerOption[] = [
  { id: "r1", unit_number: "T-11", status: "out_of_service", hookedTo: null },
  { id: "r2", unit_number: "T-22", hookedTo: { truckId: "k2", unitNumber: "1050" } },
  { id: "r3", unit_number: "T-33", hookedTo: null },
  { id: "r4", unit_number: "T-44", hookedTo: { truckId: "k1", unitNumber: "1041" } },
];

const ui = (current: string | null = null) => (
  <HookTrailerDialog truckId="k1" truckUnit="1041" currentTrailerUnit={current} currentTrailerId={current ? "r4" : null} options={options} closeHref="/trucks?id=k1" />
);
const dlg = () => within(screen.getByRole("dialog"));

beforeEach(() => vi.mocked(hookTrailer).mockClear());

describe("HookTrailerDialog", () => {
  it("orders free trailers first, then those on other trucks, and leaves out this truck's own", () => {
    render(ui());
    expect(dlg().getByRole("heading", { name: "Hook trailer to 1041" })).toBeTruthy();
    const select = dlg().getByRole("combobox", { name: "Trailer" });
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Choose a trailer", "T-33", "T-11 · out of service", "T-22 · on 1050"]);
  });

  it("shows the take-over box only for a trailer on another truck", () => {
    render(ui());
    expect(dlg().queryByLabelText("Take it from truck 1050")).toBeNull();
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r2" } });
    expect(dlg().getByLabelText("Take it from truck 1050")).toBeTruthy();
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r3" } });
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
  });

  it("says which trailer will be unhooked", () => {
    render(ui("T-99"));
    const hint = dlg().getByText("Trailer T-99 will be unhooked.");
    expect(dlg().getByRole("combobox", { name: "Trailer" }).getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
  });

  it("shows no unhook hint when the truck has no trailer", () => {
    render(ui(null));
    expect(dlg().queryByText(/will be unhooked/)).toBeNull();
  });

  it("does not carry a tick from one truck to another", () => {
    const two: TrailerOption[] = [
      { id: "r2", unit_number: "T-22", hookedTo: { truckId: "k2", unitNumber: "1050" } },
      { id: "r5", unit_number: "T-55", hookedTo: { truckId: "k5", unitNumber: "1080" } },
    ];
    render(<HookTrailerDialog truckId="k1" truckUnit="1041" currentTrailerUnit={null} currentTrailerId={null} options={two} closeHref="/trucks?id=k1" />);
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r2" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1050"));
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r5" } });
    expect((dlg().getByLabelText("Take it from truck 1080") as HTMLInputElement).checked).toBe(false);
  });

  it("posts the note and the ticked take-over, and keeps the tick after a failed submit", async () => {
    vi.mocked(hookTrailer).mockResolvedValueOnce({ error: "trailer_taken", values: { trailer_id: "r2", take_over: "on", note: "Swap" } });
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r2" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1050"));
    fireEvent.change(dlg().getByLabelText("Note"), { target: { value: "Swap" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await dlg().findByRole("alert");
    const form = vi.mocked(hookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("note")).toBe("Swap");
    expect(form.get("take_over")).toBe("on");
    expect((dlg().getByLabelText("Take it from truck 1050") as HTMLInputElement).checked).toBe(true);
  });

  it("after a failed submit, a different hooked pick starts unticked", async () => {
    const two: TrailerOption[] = [
      { id: "r2", unit_number: "T-22", hookedTo: { truckId: "k2", unitNumber: "1050" } },
      { id: "r5", unit_number: "T-55", hookedTo: { truckId: "k5", unitNumber: "1080" } },
    ];
    vi.mocked(hookTrailer).mockResolvedValueOnce({ error: "save_failed", values: { trailer_id: "r2", take_over: "on" } });
    render(<HookTrailerDialog truckId="k1" truckUnit="1041" currentTrailerUnit={null} currentTrailerId={null} options={two} closeHref="/trucks?id=k1" />);
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r2" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1050"));
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await dlg().findByRole("alert");
    expect((dlg().getByLabelText("Take it from truck 1050") as HTMLInputElement).checked).toBe(true);
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r5" } });
    expect((dlg().getByLabelText("Take it from truck 1080") as HTMLInputElement).checked).toBe(false);
  });

  it("posts the hidden fields and the picked trailer", async () => {
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r2" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1050"));
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await waitFor(() => expect(hookTrailer).toHaveBeenCalledTimes(1));
    const form = vi.mocked(hookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("truck_id")).toBe("k1");
    expect(form.get("trailer_id")).toBe("r2");
    expect(form.get("take_over")).toBe("on");
    expect(form.get("returnTo")).toBe("/trucks?id=k1");
    // What the dialog showed (0057): the picked trailer is on truck k2, this truck has none.
    expect(form.get("seen")).toBe("1");
    expect(form.get("seen_trailer_truck")).toBe("k2");
    expect(form.get("seen_truck_trailer")).toBe("");
  });

  it("posts the trailer this truck has now as seen", async () => {
    render(ui("T-44"));
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r3" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await waitFor(() => expect(hookTrailer).toHaveBeenCalledTimes(1));
    const form = vi.mocked(hookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("seen_trailer_truck")).toBe("");
    expect(form.get("seen_truck_trailer")).toBe("r4");
  });

  it("says that something changed when the database refuses a stale hook", async () => {
    vi.mocked(hookTrailer).mockResolvedValueOnce({ error: "hook_changed", values: { trailer_id: "r3" } });
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r3" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    expect((await dlg().findByRole("alert")).textContent).toBe("The trailer or the truck changed meanwhile. Check again and save.");
  });

  it("shows the action's error and keeps the posted values", async () => {
    vi.mocked(hookTrailer).mockResolvedValueOnce({ error: "trailer_taken", values: { trailer_id: "r2", note: "Swap" } });
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Trailer" }), { target: { value: "r2" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    expect((await dlg().findByRole("alert")).textContent).toBe("This trailer is on another truck.");
    expect((dlg().getByRole("combobox", { name: "Trailer" }) as HTMLSelectElement).value).toBe("r2");
    expect((dlg().getByLabelText("Note") as HTMLTextAreaElement).value).toBe("Swap");
    expect(dlg().getByLabelText("Take it from truck 1050")).toBeTruthy();
  });
});
