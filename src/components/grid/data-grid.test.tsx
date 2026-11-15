import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { parseGridState } from "@/lib/grid/url-state";
import type { GridSchema } from "@/lib/grid/types";
import { DataGrid } from "./data-grid";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/x",
}));
afterEach(cleanup);

// Fix wave 1115, item 6: long plain text is cut to one line, the full text in the cell's tooltip.
describe("DataGrid cells", () => {
  it("a plain-text cell carries its text as the title; an element or empty cell none", () => {
    const schema: GridSchema = { sortable: [], filters: [] };
    const long = "Note ".repeat(200).trim();
    render(
      <DataGrid
        tableKey="t"
        pathname="/x"
        searchParams={{}}
        schema={schema}
        state={parseGridState({}, schema)}
        columns={[
          { key: "name", header: "Name", cell: (r: { id: string; note: string }) => <b>{r.id}</b> },
          { key: "note", header: "Note", width: 280, cell: (r: { id: string; note: string }) => r.note },
        ]}
        rows={[
          { id: "a", note: long },
          { id: "b", note: "" },
        ]}
        total={2}
        prefs={null}
        empty={null}
      />,
    );
    const cell = screen.getByText(long);
    expect(cell).toHaveAttribute("title", long);
    expect(cell).toHaveClass("overflow-hidden", "text-ellipsis", "whitespace-nowrap");
    expect(screen.getByText("a").closest("td")).not.toHaveAttribute("title");
    expect(document.querySelectorAll("td[title]")).toHaveLength(1);
  });
});

describe("the search box (fix wave 1115, item 9)", () => {
  it("a short placeholder; the fuller hint is its accessible name and tooltip", () => {
    const schema: GridSchema = { sortable: [], filters: [], searchPlaceholder: "Search accidents", searchHint: "Search by driver, unit, load, city or description, then press Enter" };
    render(<DataGrid tableKey="t" pathname="/x" searchParams={{}} schema={schema} state={parseGridState({}, schema)} columns={[]} rows={[]} total={0} prefs={null} empty={null} />);
    const box = screen.getByRole("searchbox", { name: "Search by driver, unit, load, city or description, then press Enter" });
    expect(box).toHaveAttribute("placeholder", "Search accidents");
    expect(box).toHaveAttribute("title", "Search by driver, unit, load, city or description, then press Enter");
  });
});
