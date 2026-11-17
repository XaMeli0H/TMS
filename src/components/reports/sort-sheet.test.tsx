import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseReportsState } from "@/lib/reports/screen";
import { sortChoices } from "./reports-screen";
import { SortSheet } from "./sort-sheet";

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

describe("the breakdown's Sort by on a phone", () => {
  it("offers the columns the table sorts by, the truck costs on the Trucks tab only", () => {
    const customers = sortChoices(parseReportsState({}));
    expect(customers.choices.map((c) => c.label)).toEqual(["Customer", "Loads", "Revenue", "Share", "Loaded mi", "Per mile", "On time"]);
    expect(customers.current).toBe("Revenue ↓");
    const trucks = sortChoices(parseReportsState({ by: "trucks", sort: "-net" }));
    expect(trucks.choices.map((c) => c.key)).toContain("net");
    expect(trucks.choices.find((c) => c.on)?.key).toBe("net");
  });

  it("a column keeps the current direction when it is the current one, else its own (names A to Z, figures high to low)", () => {
    const s = sortChoices(parseReportsState({ by: "trucks", sort: "loads" }));
    expect(s.choices.find((c) => c.key === "loads")!.href).toContain("sort=loads");
    expect(s.choices.find((c) => c.key === "name")!.href).toContain("sort=name");
    expect(s.choices.find((c) => c.key === "net")!.href).toContain("sort=-net");
    expect(s.directions.map((d) => [d.label, d.on])).toEqual([
      ["Ascending", true],
      ["Descending", false],
    ]);
  });

  it("opens as a bottom sheet of links from a phone-only button", () => {
    render(<SortSheet {...sortChoices(parseReportsState({}))} />);
    const button = screen.getByRole("button", { name: "Sort by Revenue ↓" });
    expect(button).toHaveClass("md:hidden");
    fireEvent.click(button);
    const sheet = screen.getByRole("dialog", { name: "Sort by" });
    expect(within(sheet).getByRole("link", { name: "Revenue" })).toHaveAttribute("aria-current", "true");
    expect(within(sheet).getByRole("link", { name: "Ascending" })).toBeInTheDocument();
  });
});
