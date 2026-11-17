import { fireEvent, render, screen } from "@testing-library/react";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }) }));

// jsdom has no modal dialogs: the sheet is a Dialog, so open and close set the attribute only.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

import { MaintenanceFiltersSheet, sheetFilterCount, type SheetFilter } from "./maintenance-filters-sheet";

const unit: SheetFilter = {
  label: "Unit",
  value: "",
  clearHref: "/maintenance",
  long: true,
  options: [
    { value: "truck:1", label: "Truck 1031", href: "/maintenance?unit=truck:1" },
    { value: "trailer:2", label: "Trailer 27735", href: "/maintenance?unit=trailer:2" },
  ],
};
const kind: SheetFilter = {
  label: "Kind",
  value: "tires",
  clearHref: "/maintenance",
  options: [
    { value: "repair", label: "Repair", href: "/maintenance?kind=repair" },
    { value: "tires", label: "Tires", href: "/maintenance?kind=tires" },
  ],
};

describe("MaintenanceFiltersSheet", () => {
  it("counts the filters in use", () => {
    expect(sheetFilterCount([unit, kind])).toBe(1);
    expect(sheetFilterCount([unit])).toBe(0);
  });

  it("is a phone-only button that names the filters in use, and opens a sheet with every filter and Export", () => {
    render(<MaintenanceFiltersSheet filters={[unit, kind]} clearHref="/maintenance" exportHref="/maintenance/export" />);
    const button = screen.getByRole("button", { name: "Filters, 1 in use" });
    expect(button.className).toContain("md:hidden");
    fireEvent.click(button);
    expect(screen.getByLabelText("Unit")).toHaveValue("");
    // The chosen kind links back to no kind; the others to themselves.
    expect(screen.getByRole("link", { name: /Tires/ })).toHaveAttribute("href", "/maintenance");
    expect(screen.getByRole("link", { name: /Repair/ })).toHaveAttribute("href", "/maintenance?kind=repair");
    expect(screen.getByRole("link", { name: "Clear all" })).toHaveAttribute("href", "/maintenance");
    expect(screen.getByRole("link", { name: "Export" })).toHaveAttribute("href", "/maintenance/export");
  });

  it("applies a unit at once", () => {
    render(<MaintenanceFiltersSheet filters={[unit, kind]} clearHref="/maintenance" exportHref={null} />);
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "trailer:2" } });
    expect(replace).toHaveBeenCalledWith("/maintenance?unit=trailer:2", { scroll: false });
    expect(screen.queryByRole("link", { name: "Export" })).toBeNull();
  });
});
