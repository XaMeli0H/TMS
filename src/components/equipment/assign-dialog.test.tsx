import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/lib/actions/equipment", () => ({ assignEquipment: vi.fn(async () => ({})) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { AssignDialog, type AssetOption } from "./assign-dialog";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const options: AssetOption[] = [
  { id: "t1", unit_number: "1041", holder: null, status: "out_of_service" },
  { id: "t2", unit_number: "1050", holder: { driverId: "d2", name: "Ana Ruiz" } },
  { id: "t3", unit_number: "1077", holder: null, status: "active" },
  { id: "t4", unit_number: "1080", holder: null, status: "needs_repair" },
];

describe("equipment AssignDialog (fix wave W2)", () => {
  it("marks a unit that is not active and lists it after the active ones; nothing is blocked", () => {
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" options={options} closeHref="/drivers?id=d1" />);
    const select = within(screen.getByRole("dialog")).getByRole("combobox", { name: "Truck" });
    const labels = [...select.querySelectorAll("option")].map((o) => o.textContent);
    expect(labels).toEqual(["Choose a truck", "1050 · with Ana Ruiz", "1077", "1041 · out of service", "1080 · needs repair"]);
    expect([...select.querySelectorAll("option")].every((o) => !o.disabled)).toBe(true);
  });
});

describe("equipment AssignDialog, truck seats (dispatchers Task 6)", () => {
  const team: AssetOption[] = [{ id: "t9", unit_number: "1090", holder: { driverId: "d2", name: "Ana Ruiz" }, coHolder: { driverId: "d3", name: "Dana Ortiz" } }];

  it("offers the seat, Driver first, and has no trailer wording", () => {
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" options={[]} closeHref="/drivers?id=d1" />);
    const dialog = screen.getByRole("dialog");
    const seat = within(dialog).getByRole("combobox", { name: "Seat" }) as HTMLSelectElement;
    expect([...seat.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Driver", "Co-driver"]);
    expect(seat.name).toBe("seat");
    expect(seat.value).toBe("primary");
    expect(dialog.textContent).toContain("Assign truck to Marcus Hill");
    expect(dialog.textContent).toContain("No trucks to assign.");
    expect(dialog.textContent?.toLowerCase()).not.toContain("trailer");
    expect((dialog.querySelector('input[name="asset_type"]') as HTMLInputElement).value).toBe("truck");
  });

  it("unticks the take-over when the pick changes to a unit held by someone else", () => {
    const two: AssetOption[] = [
      { id: "ta", unit_number: "1001", holder: { driverId: "da", name: "Ana A" } },
      { id: "tb", unit_number: "1002", holder: { driverId: "db", name: "Ben B" } },
    ];
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" options={two} closeHref="/drivers?id=d1" />);
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByRole("combobox", { name: "Truck" }), { target: { value: "ta" } });
    fireEvent.click(dialog.getByLabelText("Take it from Ana A"));
    expect((dialog.getByLabelText("Take it from Ana A") as HTMLInputElement).checked).toBe(true);
    fireEvent.change(dialog.getByRole("combobox", { name: "Truck" }), { target: { value: "tb" } });
    expect((dialog.getByLabelText("Take it from Ben B") as HTMLInputElement).checked).toBe(false);
  });

  it("keeps the posted take-over ticked for the posted unit only", async () => {
    const two: AssetOption[] = [
      { id: "ta", unit_number: "1001", holder: { driverId: "da", name: "Ana A" } },
      { id: "tb", unit_number: "1002", holder: { driverId: "db", name: "Ben B" } },
    ];
    const { assignEquipment } = await import("@/lib/actions/equipment");
    vi.mocked(assignEquipment).mockResolvedValueOnce({ error: "conflict", values: { asset_id: "ta", seat: "primary", take_over: "on" } } as never);
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" options={two} closeHref="/drivers?id=d1" />);
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByRole("combobox", { name: "Truck" }), { target: { value: "ta" } });
    fireEvent.click(dialog.getByLabelText("Take it from Ana A"));
    fireEvent.click(dialog.getByRole("button", { name: "Assign" }));
    // The user's own tick is on screen before the reply, so wait for the reply's alert: the fields remount then.
    await dialog.findByRole("alert");
    expect((dialog.getByLabelText("Take it from Ana A") as HTMLInputElement).checked).toBe(true);
    fireEvent.change(dialog.getByRole("combobox", { name: "Truck" }), { target: { value: "tb" } });
    expect((dialog.getByLabelText("Take it from Ben B") as HTMLInputElement).checked).toBe(false);
  });

  it("offers the take-over from whoever holds the chosen seat", () => {
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" options={team} closeHref="/drivers?id=d1" />);
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByRole("combobox", { name: "Truck" }), { target: { value: "t9" } });
    expect(dialog.getByLabelText("Take it from Ana Ruiz")).toBeTruthy();
    fireEvent.change(dialog.getByRole("combobox", { name: "Seat" }), { target: { value: "co" } });
    expect(dialog.getByLabelText("Take it from Dana Ortiz")).toBeTruthy();
    expect(dialog.queryByLabelText("Take it from Ana Ruiz")).toBeNull();
  });
});
