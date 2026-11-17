import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FiltersSheet } from "./filters-sheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

describe("FiltersSheet", () => {
  it("a phone-only button that says how many filters are in use", () => {
    render(
      <FiltersSheet count={2}>
        <form aria-label="Filter expenses" />
      </FiltersSheet>,
    );
    const button = screen.getByRole("button", { name: "Filters, 2 in use" });
    expect(button).toHaveClass("md:hidden");
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("opens the caller's form in a bottom sheet", () => {
    render(
      <FiltersSheet count={0}>
        <form aria-label="Filter expenses" />
      </FiltersSheet>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const sheet = screen.getByRole("dialog", { name: "Filters" });
    expect(sheet).toHaveAttribute("data-sheet", "auto");
    expect(sheet).toContainElement(screen.getByRole("form", { name: "Filter expenses" }));
  });
});
