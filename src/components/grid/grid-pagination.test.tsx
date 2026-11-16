import { render, screen } from "@testing-library/react";
import type { GridSchema, GridState } from "@/lib/grid/types";
import { parseGridState } from "@/lib/grid/url-state";
import { GridPagination } from "./grid-pagination";

const schema: GridSchema = { tabs: ["all"], defaultTab: "all", sortable: [], filters: [], defaultSort: { key: "name", dir: "asc" } };
const state: GridState = parseGridState({}, schema);

// B5: an empty list shows no "0–0 of 0" (the empty state already says there is nothing).
describe("GridPagination", () => {
  it("shows the range when there are rows", () => {
    render(<GridPagination pathname="/trucks" schema={schema} state={state} total={2} rowCount={2} />);
    expect(screen.getByText("1–2 of 2")).toBeInTheDocument();
  });

  it("shows no range with no rows, and keeps the page links", () => {
    const { container } = render(<GridPagination pathname="/trucks" schema={schema} state={state} total={0} rowCount={0} />);
    expect(container).not.toHaveTextContent(/0–0|of 0\b/);
    expect(screen.getByRole("navigation", { name: "Pages" })).toBeInTheDocument();
  });

  it("stays on one line: the range and page links never shrink, the extras give way (OPS-9)", () => {
    const { container } = render(
      <GridPagination pathname="/loads" schema={schema} state={state} total={15} rowCount={15}>
        <span>15 loads · $28,184.56 linehaul</span>
      </GridPagination>,
    );
    const footer = container.querySelector("[data-grid-footer]") as HTMLElement;
    expect(footer).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("1–15 of 15")).toHaveClass("shrink-0");
    expect(screen.getByRole("navigation", { name: "Pages" })).toHaveClass("shrink-0");
    expect(screen.getByText("15 loads · $28,184.56 linehaul").parentElement).toHaveClass("min-w-0", "truncate");
  });
});
