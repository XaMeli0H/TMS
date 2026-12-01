import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseGridState } from "@/lib/grid/url-state";
import type { FilterDef, GridSchema } from "@/lib/grid/types";
import { GridFiltersSheet } from "./grid-filters-sheet";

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
afterEach(() => {
  cleanup();
  replace.mockReset();
});

const FILTERS: FilterDef[] = [
  { key: "status", label: "Status", type: "enum", options: [{ value: "booked", label: "Booked" }, { value: "assigned", label: "Assigned" }] },
  { key: "pickup", label: "Pickup", type: "date" },
];
const SCHEMA: GridSchema = { sortable: ["pickup", "rate"], filters: [{ key: "status", type: "enum", values: ["booked", "assigned"] }, { key: "pickup", type: "date" }], defaultSort: { key: "pickup", dir: "desc" } };

function sheet(params: Record<string, string>) {
  const state = parseGridState(params, SCHEMA);
  return render(
    <GridFiltersSheet pathname="/loads" schema={SCHEMA} state={state} filters={FILTERS} sortOptions={[{ key: "pickup", header: "Pickup" }, { key: "rate", header: "Rate" }]} onSubmit={vi.fn()}>
      <a href="/loads/export">Export</a>
    </GridFiltersSheet>,
  );
}

describe("GridFiltersSheet (docs/mobile.md)", () => {
  it("the button says how many filters are in use, and nothing when none is", () => {
    const { unmount } = sheet({});
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    unmount();
    sheet({ "f.status": "booked,assigned", "f.pickup": "2026-11-01..2026-11-30", q: "tql" });
    const button = screen.getByRole("button", { name: "Filters, 2 in use" });
    expect(button).toHaveTextContent("2");
    expect(button.className).toContain("md:hidden");
  });

  it("opens a bottom sheet with the sort, every filter and the list's tools", () => {
    sheet({ "f.status": "booked" });
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
    const dialog = screen.getByRole("dialog", { name: "Filters" });
    expect(dialog).toHaveAttribute("data-sheet", "auto");
    expect(within(dialog).getByLabelText("Sort")).toHaveValue("pickup");
    expect(within(dialog).getByRole("button", { name: "Descending" })).toHaveAttribute("aria-pressed", "true");
    const booked = within(dialog).getByRole("link", { name: /^Booked/ });
    expect(booked).toHaveTextContent("selected");
    // Choosing again removes the value; the link keeps the rest of the list's state.
    expect(booked.getAttribute("href")).not.toContain("f.status");
    expect(within(dialog).getByRole("link", { name: /^Assigned/ }).getAttribute("href")).toContain("f.status=booked,assigned");
    expect(document.getElementById(`${within(dialog).getByLabelText("From").id}-value`)).toHaveAttribute("name", "f.pickup.from");
    expect(within(dialog).getByRole("link", { name: "Export" })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Clear all" })).toBeInTheDocument();
  });

  it("changing the sort replaces the URL; Show results closes the sheet", () => {
    sheet({});
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "rate" } });
    expect(replace).toHaveBeenCalledWith("/loads?sort=rate", { scroll: false });
    fireEvent.click(screen.getByRole("button", { name: "Show results" }));
    expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull();
  });
});
