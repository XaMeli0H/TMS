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
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" type="truck" options={options} closeHref="/drivers?id=d1" />);
    const select = within(screen.getByRole("dialog")).getByRole("combobox", { name: "Truck" });
    const labels = [...select.querySelectorAll("option")].map((o) => o.textContent);
    expect(labels).toEqual(["Choose a truck", "1050 · with Ana Ruiz", "1077", "1041 · out of service", "1080 · needs repair"]);
    expect([...select.querySelectorAll("option")].every((o) => !o.disabled)).toBe(true);
  });
});

describe("equipment AssignDialog, truck seats (dispatchers Task 6)", () => {
  const team: AssetOption[] = [{ id: "t9", unit_number: "1090", holder: { driverId: "d2", name: "Ana Ruiz" }, coHolder: { driverId: "d3", name: "Dana Ortiz" } }];

  it("offers the seat for a truck, Driver first, and none for a trailer", () => {
    const { unmount } = render(<AssignDialog driverId="d1" driverName="Marcus Hill" type="truck" options={team} closeHref="/drivers?id=d1" />);
    const seat = within(screen.getByRole("dialog")).getByRole("combobox", { name: "Seat" }) as HTMLSelectElement;
    expect([...seat.querySelectorAll("option")].map((o) => o.textContent)).toEqual(["Driver", "Co-driver"]);
    expect(seat.name).toBe("seat");
    expect(seat.value).toBe("primary");
    unmount();
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" type="trailer" options={[]} closeHref="/drivers?id=d1" />);
    expect(within(screen.getByRole("dialog")).queryByRole("combobox", { name: "Seat" })).toBeNull();
  });

  it("offers the take-over from whoever holds the chosen seat", () => {
    render(<AssignDialog driverId="d1" driverName="Marcus Hill" type="truck" options={team} closeHref="/drivers?id=d1" />);
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByRole("combobox", { name: "Truck" }), { target: { value: "t9" } });
    expect(dialog.getByLabelText("Take it from Ana Ruiz")).toBeTruthy();
    fireEvent.change(dialog.getByRole("combobox", { name: "Seat" }), { target: { value: "co" } });
    expect(dialog.getByLabelText("Take it from Dana Ortiz")).toBeTruthy();
    expect(dialog.queryByLabelText("Take it from Ana Ruiz")).toBeNull();
  });
});
