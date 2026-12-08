import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

// Fleet board edit mode: the first column holds buttons; a button inside the row link followed the link and
// dropped the save. A column with link: false is never wrapped; the row link goes on the first column that allows it.
describe("the row link", () => {
  it("skips a column that opts out and wraps the next one", () => {
    const schema: GridSchema = { sortable: [], filters: [] };
    render(
      <DataGrid
        tableKey="t"
        pathname="/x"
        searchParams={{}}
        schema={schema}
        state={parseGridState({}, schema)}
        columns={[
          { key: "ctl", header: "Board", link: false, cell: () => <button type="button">Hide</button> },
          { key: "name", header: "Name", cell: (r: { id: string }) => r.id },
        ]}
        rows={[{ id: "a" }]}
        total={1}
        prefs={null}
        empty={null}
      />,
    );
    expect(screen.getByRole("button", { name: "Hide" }).closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: "a" })).toHaveAttribute("href", "/x?id=a");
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

// Phone (docs/mobile.md): the same table carries each cell's phone role; the card's line breaks are the
// row's ::before and ::after (globals.css), so a desktop row has exactly its columns' cells.
describe("DataGrid card rows", () => {
  type Row = { id: string; name: string; city: string; note: string };
  const schema: GridSchema = { sortable: [], filters: [] };
  const grid = (columns: Parameters<typeof DataGrid<Row>>[0]["columns"]) =>
    render(
      <DataGrid<Row>
        tableKey="t"
        pathname="/x"
        searchParams={{}}
        schema={schema}
        state={parseGridState({}, schema)}
        columns={columns}
        rows={[{ id: "a", name: "Truck 1", city: "Chicago", note: "" }]}
        total={1}
        prefs={null}
        empty={null}
      />,
    );

  it("marks each cell with its role and adds no cell of its own (the desktop row is the same)", () => {
    grid([
      { key: "name", header: "Name", cell: (r) => r.name },
      { key: "status", header: "Status", cell: () => "Active" },
      { key: "city", header: "City", align: "right", phone: "tertiary", cell: (r) => r.city },
      { key: "note", header: "Note", phone: "secondary", cell: (r) => r.note },
    ]);
    const table = screen.getByRole("table");
    expect(table).toHaveAttribute("data-cards");
    // Both a secondary and a tertiary line: both breaks (the row's ::before and ::after), no attribute.
    expect(table).not.toHaveAttribute("data-card-breaks");
    const cells = [...table.querySelectorAll("tbody tr > *")];
    expect(cells.map((c) => c.getAttribute("data-phone"))).toEqual(["primary", "primary", "tertiary", "secondary"]);
    expect(cells[0]).toHaveTextContent("Truck 1");
    expect(cells[2]).toHaveAttribute("data-align", "right");
  });

  it("says how many line breaks a card needs when a line is not used", () => {
    const { unmount } = grid([
      { key: "name", header: "Name", cell: (r) => r.name },
      { key: "city", header: "City", phone: "tertiary", cell: (r) => r.city },
    ]);
    expect(screen.getByRole("table")).toHaveAttribute("data-card-breaks", "1");
    unmount();
    grid([
      { key: "name", header: "Name", cell: (r) => r.name },
      { key: "status", header: "Status", phone: "primary", cell: () => "Active" },
    ]);
    expect(screen.getByRole("table")).toHaveAttribute("data-card-breaks", "0");
  });

  it("shows a phoneCell beside the desktop cell, and leaves the column off the card when it has nothing", () => {
    grid([
      { key: "name", header: "Name", cell: (r) => r.name },
      { key: "city", header: "City", phone: "secondary", phoneCell: (r) => `in ${r.city}`, cell: (r) => r.city },
      { key: "note", header: "Note", phone: "secondary", phoneCell: (r) => r.note || null, cell: (r) => r.note },
    ]);
    const cells = [...screen.getByRole("table").querySelectorAll("tbody tr > td")];
    const city = cells.find((c) => c.textContent?.includes("Chicago"))!;
    expect(city.querySelector(".max-md\\:hidden")).toHaveTextContent("Chicago");
    expect(city.querySelector(".max-md\\:inline")).toHaveTextContent("in Chicago");
    expect(cells.at(-1)).toHaveAttribute("data-phone", "hidden");
  });
});

// Dispatchers Task 6: row selection for bulk actions (a client island inside the server grid).
describe("DataGrid selection", () => {
  const schema: GridSchema = { sortable: [], filters: [] };
  const draw = (onSelectionChange: (ids: string[]) => void) =>
    render(
      <DataGrid
        tableKey="t"
        pathname="/x"
        searchParams={{}}
        schema={schema}
        state={parseGridState({}, schema)}
        columns={[{ key: "name", header: "Name", cell: (r: { id: string; name: string }) => r.name }]}
        rows={[
          { id: "a", name: "Alpha" },
          { id: "b", name: "Bravo" },
        ]}
        total={2}
        prefs={null}
        empty={null}
        selection={{ label: (r: { id: string; name: string }) => r.name, bar: <span>Bar</span>, onSelectionChange }}
      />,
    );

  it("calls onSelectionChange with the checked ids", () => {
    const spy = vi.fn();
    draw(spy);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Bravo" }));
    expect(spy).toHaveBeenLastCalledWith(["b"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
    expect(spy).toHaveBeenLastCalledWith(["a", "b"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
    expect(spy).toHaveBeenLastCalledWith([]);
  });

  it("shows the bar only while something is checked", () => {
    draw(vi.fn());
    expect(screen.queryByText("Bar")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alpha" }));
    expect(screen.getByText("Bar")).toBeInTheDocument();
    expect(screen.getByText("1 selected")).toBeInTheDocument();
  });

  it("draws no checkboxes without selection", () => {
    render(<DataGrid tableKey="t" pathname="/x" searchParams={{}} schema={schema} state={parseGridState({}, schema)} columns={[{ key: "name", header: "Name", cell: (r: { id: string }) => r.id }]} rows={[{ id: "a" }]} total={1} prefs={null} empty={null} />);
    expect(screen.queryByRole("checkbox", { name: /^Select/ })).toBeNull();
  });
});

describe("DataGrid layout edit and sortable rows", () => {
  const schema: GridSchema = { sortable: ["name"], filters: [] };
  const cols = [
    { key: "name", header: "Name", sortable: true, cell: (r: { id: string }) => r.id },
    { key: "note", header: "Note", cell: () => "x" },
  ];
  const rows = [{ id: "a" }, { id: "b" }];

  it("draws the editable header and keeps every row in the sortable body", () => {
    render(<DataGrid tableKey="t" pathname="/x" searchParams={{}} schema={schema} state={parseGridState({}, schema)} columns={cols} rows={rows} total={2} prefs={null} empty={null} layoutEdit sortableRows={{ roomId: "room-1", labels: {} }} />);
    expect(screen.getByRole("separator", { name: "Resize Name" })).toBeInTheDocument();
    expect(document.querySelector("thead button[aria-label=\"Drag Note\"]")).not.toBeNull();
    expect(document.querySelectorAll("tbody tr[data-row-id]")).toHaveLength(2);
  });

  it("is the plain header and body without the props", () => {
    render(<DataGrid tableKey="t" pathname="/x" searchParams={{}} schema={schema} state={parseGridState({}, schema)} columns={cols} rows={rows} total={2} prefs={null} empty={null} />);
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("has no Rows per page select while rows are draggable", () => {
    render(<DataGrid tableKey="t" pathname="/x" searchParams={{}} schema={schema} state={parseGridState({}, schema)} columns={cols} rows={rows} total={2} prefs={null} empty={null} sortableRows={{ roomId: "room-1", labels: {} }} />);
    expect(screen.queryByRole("combobox", { name: "Rows per page" })).toBeNull();
  });

  it("has the Rows per page select without sortable rows", () => {
    render(<DataGrid tableKey="t" pathname="/x" searchParams={{}} schema={schema} state={parseGridState({}, schema)} columns={cols} rows={rows} total={2} prefs={null} empty={null} />);
    expect(screen.getByRole("combobox", { name: "Rows per page" })).toBeInTheDocument();
  });
});
