import { parseGridState } from "@/lib/grid/url-state";
import { TRUCK_FILTERS, TRUCK_LIST } from "@/lib/trucks/list";
import { clampPage, exportHref, gridSchemaFor, planList, sanitizeSearch, statusTabs } from "./list";

const UUID = "00000000-0000-4000-8000-000000000001";

describe("list plans (also the CSV export of a filtered list)", () => {
  const schema = gridSchemaFor(TRUCK_LIST, TRUCK_FILTERS);

  it("plans tab, enum filter, sort and search", () => {
    const st = parseGridState({ tab: "needs_repair", "f.ownership": "owned,stolen", sort: "-unit", q: "10,4)" }, schema); // the parser drops "stolen"
    expect(planList(TRUCK_LIST, st)).toEqual({
      source: "trucks",
      select: TRUCK_LIST.select,
      archived: false,
      eq: [["status", "needs_repair"]],
      in: [["ownership", ["owned"]]],
      isNull: [],
      or: "unit_number.ilike.%104%,vin.ilike.%104%,plate_number.ilike.%104%,make.ilike.%104%,model.ilike.%104%,vendor.ilike.%104%",
      order: [
        { column: "unit_number", ascending: false },
        { column: "id", ascending: true },
      ],
    });
  });

  it("archived and all tabs", () => {
    expect(planList(TRUCK_LIST, parseGridState({ tab: "archived" }, schema))).toMatchObject({ archived: true, eq: [] });
    expect(planList(TRUCK_LIST, parseGridState({ tab: "all" }, schema))).toMatchObject({ archived: false, eq: [], isNull: [] });
  });

  it("default tab and sort", () => {
    expect(planList(TRUCK_LIST, parseGridState({}, schema))).toMatchObject({
      eq: [["status", "active"]],
      or: null,
      order: [
        { column: "unit_number", ascending: true },
        { column: "id", ascending: true },
      ],
    });
  });

  it("export link keeps the list state, not the page or the open record", () => {
    const u = new URL(exportHref("/trucks", schema, parseGridState({ tab: "needs_repair", page: "3", id: UUID, q: "fl" }, schema)), "http://x");
    expect(u.pathname).toBe("/trucks/export");
    expect(Object.fromEntries(u.searchParams)).toEqual({ tab: "needs_repair", q: "fl" });
    expect(exportHref("/trucks", schema, parseGridState({}, schema))).toBe("/trucks/export"); // defaults omitted
  });

  it("status tabs, then All, then Archived", () => {
    expect(Object.keys(TRUCK_LIST.tabs)).toEqual(["active", "needs_repair", "out_of_service", "on_hold", "for_sale", "inactive", "all", "archived"]);
    expect(statusTabs([{ value: "open", label: "Open", tone: "ok" }], "state")).toEqual({
      open: { label: "Open", archived: false, eq: { state: "open" } },
      all: { label: "All", archived: false },
      archived: { label: "Archived", archived: true },
    });
  });

  it("search text cannot break out of the or() expression", () => {
    expect(sanitizeSearch(` a,b(c)*d%e\\f"g'h `)).toBe("abcdefgh");
    expect(sanitizeSearch("x".repeat(80))).toHaveLength(60);
  });
});

describe("clampPage (R2)", () => {
  it("a page past the end becomes the last page; an empty list is page 1", () => {
    expect(clampPage(7, 120)).toBe(3);
    expect(clampPage(3, 120)).toBe(3);
    expect(clampPage(2, 100)).toBe(2);
    expect(clampPage(3, 100)).toBe(2);
    expect(clampPage(5, 0)).toBe(1);
  });
});
