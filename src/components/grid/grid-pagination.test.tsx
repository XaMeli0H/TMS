import { render, screen } from "@testing-library/react";
import type { GridSchema, GridState } from "@/lib/grid/types";
import { parseGridState } from "@/lib/grid/url-state";
import { GridPagination } from "./grid-pagination";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/actions/table-prefs", () => ({ saveTableSettings: vi.fn(async () => ({ ok: true })) }));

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

  it("offers 50, 100, 150 and All, and notes the 1,000 cap (B3)", () => {
    render(<GridPagination pathname="/trucks" schema={schema} state={state} total={1500} rowCount={1000} pageSize="all" tableKey="trucks" />);
    expect(screen.getByText("1–1000 of 1500")).toBeInTheDocument();
    expect(screen.getByText("Showing the first 1,000")).toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: "Rows per page" });
    expect(select.querySelectorAll("option")).toHaveLength(4);
    expect(select).toHaveValue("all");
  });

  it("ranges by the page size", () => {
    const s2 = { ...state, page: 2 };
    render(<GridPagination pathname="/trucks" schema={schema} state={s2} total={250} rowCount={100} pageSize={100} tableKey="trucks" />);
    expect(screen.getByText("101–200 of 250")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
  });
});
