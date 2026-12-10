import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { hookTrailer } from "@/lib/actions/trailer-hooks";
import { errorMessage } from "@/lib/errors/messages";

vi.mock("@/lib/actions/trailer-hooks", () => ({ hookTrailer: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { HookToTruckDialog, type TruckOption } from "./hook-to-truck-dialog";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const options: TruckOption[] = [
  { id: "k1", unit_number: "1041", trailer: { id: "r1", unitNumber: "T-11" } },
  { id: "k2", unit_number: "1050", trailer: null },
  { id: "k3", unit_number: "1060", trailer: { id: "r3", unitNumber: "T-33" } },
  { id: "k4", unit_number: "1070", status: "needs_repair", trailer: null },
];

const ui = (hookedTo: { truckId: string; unitNumber: string } | null = null) => (
  <HookToTruckDialog trailerId="r9" trailerUnit="T-99" hookedTo={hookedTo} options={options} closeHref="/trailers?id=r9" />
);
const dlg = () => within(screen.getByRole("dialog"));

beforeEach(() => vi.mocked(hookTrailer).mockClear());

describe("HookToTruckDialog", () => {
  it("lists trucks without a trailer first and leaves out the truck it is on", () => {
    render(ui({ truckId: "k1", unitNumber: "1041" }));
    expect(dlg().getByRole("heading", { name: "Hook T-99 to a truck" })).toBeTruthy();
    const select = dlg().getByRole("combobox", { name: "Truck" });
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Choose a truck", "1050", "1070 · needs repair", "1060 · with T-33"]);
  });

  it("shows the take-over box, unticked, only when the trailer is hooked now", () => {
    const { unmount } = render(ui());
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
    unmount();
    render(ui({ truckId: "k1", unitNumber: "1041" }));
    expect((dlg().getByLabelText("Take it from truck 1041") as HTMLInputElement).checked).toBe(false);
  });

  it("warns which trailer will be unhooked from the picked truck", () => {
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Truck" }), { target: { value: "k3" } });
    const hint = dlg().getByText("Trailer T-33 will be unhooked from 1060.");
    expect(dlg().getByRole("combobox", { name: "Truck" }).getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    fireEvent.change(dlg().getByRole("combobox", { name: "Truck" }), { target: { value: "k2" } });
    expect(dlg().queryByText(/will be unhooked/)).toBeNull();
  });

  it("posts the hidden fields and the picked truck", async () => {
    render(ui({ truckId: "k1", unitNumber: "1041" }));
    fireEvent.change(dlg().getByRole("combobox", { name: "Truck" }), { target: { value: "k2" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1041"));
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await waitFor(() => expect(hookTrailer).toHaveBeenCalledTimes(1));
    const form = vi.mocked(hookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("trailer_id")).toBe("r9");
    expect(form.get("truck_id")).toBe("k2");
    expect(form.get("take_over")).toBe("on");
    expect(form.get("returnTo")).toBe("/trailers?id=r9");
    // What the dialog showed (0057): the trailer on 1041, truck k2 without a trailer.
    expect(form.get("seen")).toBe("1");
    expect(form.get("seen_trailer_truck")).toBe("k1");
    expect(form.get("seen_truck_trailer")).toBe("");
  });

  it("posts the picked truck's trailer as seen", async () => {
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Truck" }), { target: { value: "k3" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await waitFor(() => expect(hookTrailer).toHaveBeenCalledTimes(1));
    const form = vi.mocked(hookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("seen_trailer_truck")).toBe("");
    expect(form.get("seen_truck_trailer")).toBe("r3");
  });

  it("shows the action's error and keeps the posted values", async () => {
    vi.mocked(hookTrailer).mockResolvedValueOnce({ error: "trailer_taken", values: { truck_id: "k2", note: "Swap" } });
    render(ui({ truckId: "k1", unitNumber: "1041" }));
    fireEvent.change(dlg().getByRole("combobox", { name: "Truck" }), { target: { value: "k2" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    expect((await dlg().findByRole("alert")).textContent).toBe(errorMessage("trailer_taken"));
    expect((dlg().getByRole("combobox", { name: "Truck" }) as HTMLSelectElement).value).toBe("k2");
    expect((dlg().getByLabelText("Note") as HTMLTextAreaElement).value).toBe("Swap");
  });

  it("brings the hint and the tick back after a failed submit, and posts the note", async () => {
    vi.mocked(hookTrailer).mockResolvedValueOnce({ error: "trailer_taken", values: { truck_id: "k3", take_over: "on", note: "Swap" } });
    render(ui({ truckId: "k1", unitNumber: "1041" }));
    fireEvent.change(dlg().getByRole("combobox", { name: "Truck" }), { target: { value: "k3" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1041"));
    fireEvent.change(dlg().getByLabelText("Note"), { target: { value: "Swap" } });
    fireEvent.click(dlg().getByRole("button", { name: "Hook" }));
    await dlg().findByRole("alert");
    const form = vi.mocked(hookTrailer).mock.calls[0][1] as FormData;
    expect(form.get("note")).toBe("Swap");
    expect(dlg().getByText("Trailer T-33 will be unhooked from 1060.")).toBeTruthy();
    expect((dlg().getByLabelText("Take it from truck 1041") as HTMLInputElement).checked).toBe(true);
  });
});
