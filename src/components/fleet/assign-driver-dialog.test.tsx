import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { assignEquipment } from "@/lib/actions/equipment";
import { hookTrailerToDriver } from "@/lib/actions/trailer-hooks";
import { errorMessage } from "@/lib/errors/messages";

vi.mock("@/lib/actions/equipment", () => ({ assignEquipment: vi.fn(async () => ({})) }));
vi.mock("@/lib/actions/trailer-hooks", () => ({ hookTrailerToDriver: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { AssignDriverDialog, type DriverOption } from "./assign-driver-dialog";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const drivers: DriverOption[] = [
  { id: "d1", name: "Marcus Hill", truckUnit: null },
  { id: "d2", name: "Ana Ruiz", truckUnit: "1050", truckId: "k2", truckTrailerUnit: null },
  { id: "d3", name: "Dana Ortiz", truckUnit: "1041", truckId: "k1", truckTrailerUnit: "T-55", truckTrailerId: "r5" },
];
const dlg = () => within(screen.getByRole("dialog"));

beforeEach(() => {
  vi.mocked(assignEquipment).mockClear();
  vi.mocked(hookTrailerToDriver).mockClear();
});

describe("AssignDriverDialog, truck mode", () => {
  const ui = (seat: "primary" | "co" = "primary", seatHolderName?: string | null) => (
    <AssignDriverDialog mode="truck" truckId="k1" truckUnit="1041" seat={seat} seatHolderName={seatHolderName} drivers={drivers} closeHref="/trucks?id=k1" />
  );

  it("keeps drivers without a truck enabled", () => {
    render(ui());
    const options = [...dlg().getByRole("combobox", { name: "Driver" }).querySelectorAll("option")];
    expect(options.find((o) => o.value === "d1")!.disabled).toBe(false);
  });

  it("offers no take-over without a seat holder", () => {
    render(ui());
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
  });

  // assign_equipment moves a driver: their row on the other truck is ended, so that truck loses them.
  it("says when the picked driver leaves another truck, and only then", () => {
    render(ui());
    const select = dlg().getByRole("combobox", { name: "Driver" });
    fireEvent.change(select, { target: { value: "d2" } });
    const hint = dlg().getByText("Ana Ruiz leaves truck 1050.");
    expect(select.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    // No truck now, or already on this truck (a seat change): nobody leaves another truck.
    fireEvent.change(select, { target: { value: "d1" } });
    expect(dlg().queryByText(/leaves truck/)).toBeNull();
    fireEvent.change(select, { target: { value: "d3" } });
    expect(dlg().queryByText(/leaves truck/)).toBeNull();
  });

  it("offers the take-over for the seat holder, posts it, and keeps the tick after a failed submit", async () => {
    vi.mocked(assignEquipment).mockResolvedValueOnce({ error: "trailer_taken", values: { driver_id: "d2", take_over: "on" } });
    render(ui("primary", "Ana Ruiz"));
    expect((dlg().getByLabelText("Take it from Ana Ruiz") as HTMLInputElement).checked).toBe(false);
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d1" } });
    fireEvent.click(dlg().getByLabelText("Take it from Ana Ruiz"));
    fireEvent.click(dlg().getByRole("button", { name: "Assign" }));
    await dlg().findByRole("alert");
    const form = vi.mocked(assignEquipment).mock.calls[0][1] as FormData;
    expect(form.get("take_over")).toBe("on");
    expect((dlg().getByLabelText("Take it from Ana Ruiz") as HTMLInputElement).checked).toBe(true);
  });

  it("titles by seat and labels a driver who has a truck", () => {
    const { unmount } = render(ui());
    expect(dlg().getByRole("heading", { name: "Assign driver to 1041" })).toBeTruthy();
    const select = dlg().getByRole("combobox", { name: "Driver" });
    expect([...select.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Choose a driver", "Marcus Hill", "Ana Ruiz · on 1050", "Dana Ortiz · on 1041"]);
    unmount();
    render(ui("co"));
    expect(dlg().getByRole("heading", { name: "Assign co-driver to 1041" })).toBeTruthy();
  });

  it("posts assignEquipment with the hidden fields and the picked driver", async () => {
    render(ui("co"));
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d2" } });
    fireEvent.click(dlg().getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(assignEquipment).toHaveBeenCalledTimes(1));
    const form = vi.mocked(assignEquipment).mock.calls[0][1] as FormData;
    expect(form.get("driver_id")).toBe("d2");
    expect(form.get("asset_type")).toBe("truck");
    expect(form.get("asset_id")).toBe("k1");
    expect(form.get("seat")).toBe("co");
    expect(form.get("returnTo")).toBe("/trucks?id=k1");
    expect(hookTrailerToDriver).not.toHaveBeenCalled();
  });

  it("shows the action's error and keeps the posted values", async () => {
    vi.mocked(assignEquipment).mockResolvedValueOnce({ error: "trailer_taken", values: { driver_id: "d2", note: "Cover" } });
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d2" } });
    fireEvent.click(dlg().getByRole("button", { name: "Assign" }));
    expect((await dlg().findByRole("alert")).textContent).toBe(errorMessage("trailer_taken"));
    expect((dlg().getByRole("combobox", { name: "Driver" }) as HTMLSelectElement).value).toBe("d2");
    expect((dlg().getByLabelText("Note") as HTMLTextAreaElement).value).toBe("Cover");
  });
});

describe("AssignDriverDialog, trailer mode", () => {
  const ui = (hookedTo: { truckId: string; unitNumber: string } | null = { truckId: "k2", unitNumber: "1050" }) => (
    <AssignDriverDialog mode="trailer" trailerId="r9" trailerUnit="T-99" hookedTo={hookedTo} drivers={drivers} closeHref="/trailers?id=r9" />
  );

  it("disables drivers without a truck and explains the hook", () => {
    render(ui());
    expect(dlg().getByRole("heading", { name: "Assign T-99 to a driver" })).toBeTruthy();
    const options = [...dlg().getByRole("combobox", { name: "Driver" }).querySelectorAll("option")];
    const marcus = options.find((o) => o.value === "d1")!;
    expect(marcus.textContent).toBe("Marcus Hill · no truck");
    expect(marcus.disabled).toBe(true);
    expect(options.find((o) => o.value === "d2")!.disabled).toBe(false);
    expect(dlg().getByText("The trailer is hooked to the driver's truck.")).toBeTruthy();
  });

  it("offers the take-over only when the driver's truck is not the one it is on", () => {
    render(ui());
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d3" } });
    expect(dlg().getByLabelText("Take it from truck 1050")).toBeTruthy();
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d2" } });
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
  });

  it("says which trailer will be unhooked from the driver's truck", () => {
    render(ui({ truckId: "k2", unitNumber: "1050" }));
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d3" } });
    const hint = dlg().getByText("Trailer T-55 will be unhooked from 1041.");
    expect(dlg().getByRole("combobox", { name: "Driver" }).getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d2" } });
    expect(dlg().queryByText(/will be unhooked/)).toBeNull();
  });

  it("gives no unhook hint when the trailer is already on the driver's truck", () => {
    render(ui({ truckId: "k1", unitNumber: "1041" }));
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d3" } });
    expect(dlg().queryByText(/will be unhooked/)).toBeNull();
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
  });

  it("offers no take-over for a trailer that is not hooked", () => {
    render(ui(null));
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d3" } });
    expect(dlg().queryByLabelText(/Take it from/)).toBeNull();
  });

  it("posts hookTrailerToDriver with the hidden fields", async () => {
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d3" } });
    fireEvent.click(dlg().getByLabelText("Take it from truck 1050"));
    fireEvent.click(dlg().getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(hookTrailerToDriver).toHaveBeenCalledTimes(1));
    const form = vi.mocked(hookTrailerToDriver).mock.calls[0][1] as FormData;
    expect(form.get("driver_id")).toBe("d3");
    expect(form.get("trailer_id")).toBe("r9");
    expect(form.get("take_over")).toBe("on");
    expect(form.get("returnTo")).toBe("/trailers?id=r9");
    // What the dialog showed (0057): Dana's truck k1 with trailer r5, this trailer on k2.
    expect(form.get("seen")).toBe("1");
    expect(form.get("seen_truck")).toBe("k1");
    expect(form.get("seen_trailer_truck")).toBe("k2");
    expect(form.get("seen_truck_trailer")).toBe("r5");
    expect(assignEquipment).not.toHaveBeenCalled();
  });

  it("shows the action's error and keeps the posted values", async () => {
    vi.mocked(hookTrailerToDriver).mockResolvedValueOnce({ error: "trailer_taken", values: { driver_id: "d3", take_over: "on", note: "Swap" } });
    render(ui());
    fireEvent.change(dlg().getByRole("combobox", { name: "Driver" }), { target: { value: "d3" } });
    fireEvent.click(dlg().getByRole("button", { name: "Assign" }));
    expect((await dlg().findByRole("alert")).textContent).toBe(errorMessage("trailer_taken"));
    expect((dlg().getByRole("combobox", { name: "Driver" }) as HTMLSelectElement).value).toBe("d3");
    expect((dlg().getByLabelText("Take it from truck 1050") as HTMLInputElement).checked).toBe(true);
  });
});
