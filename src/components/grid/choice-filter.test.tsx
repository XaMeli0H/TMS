import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ChoiceFilter } from "./choice-filter";

afterEach(cleanup);

// Fix wave 1115, item 3: Maintenance's filters as chips in one row, like the grid lists.
const options = [
  { value: "truck:1", label: "Truck 1031", href: "/maintenance?unit=truck%3A1" },
  { value: "trailer:2", label: "Trailer 27732", href: "/maintenance?unit=trailer%3A2" },
];

describe("ChoiceFilter", () => {
  it("unused: a dashed chip named after the filter; its options are links", () => {
    render(<ChoiceFilter label="Unit" options={options} value="" clearHref="/maintenance" />);
    const trigger = document.querySelector('summary[aria-label="Unit filter"]')!;
    expect(trigger).toHaveTextContent("Unit");
    expect(trigger.querySelector("span")).toHaveClass("border-dashed");
    fireEvent.click(trigger);
    const menu = screen.getByRole("group", { name: "Unit filter" });
    expect(within(menu).getByRole("link", { name: /^Truck 1031\s*not selected$/ })).toHaveAttribute("href", "/maintenance?unit=truck%3A1");
    expect(screen.queryByRole("link", { name: "Clear Unit filter" })).toBeNull();
  });

  it("chosen: the chip names the choice; the chosen option and the x clear it", () => {
    render(<ChoiceFilter label="Unit" options={options} value="truck:1" clearHref="/maintenance" />);
    const trigger = document.querySelector('summary[aria-label="Unit filter"]')!;
    expect(trigger).toHaveTextContent("Unit: Truck 1031");
    expect(screen.getByRole("link", { name: "Clear Unit filter" })).toHaveAttribute("href", "/maintenance");
    fireEvent.click(trigger);
    expect(within(screen.getByRole("group", { name: "Unit filter" })).getByRole("link", { name: /^Truck 1031\s*selected$/ })).toHaveAttribute("href", "/maintenance");
  });
});
