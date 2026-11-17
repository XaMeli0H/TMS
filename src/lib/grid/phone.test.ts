import { activeFilterCount, DEFAULT_SECONDARY, isCustomSort, phoneRoles } from "./phone";
import type { FilterDef, GridState } from "./types";

const cols = (...keys: string[]) => keys.map((key) => ({ key }));

describe("phoneRoles (docs/mobile.md: a list's card rows)", () => {
  it("defaults: the first column and Status on the first line, the next two on the second, the rest hidden", () => {
    expect(phoneRoles(cols("unit", "status", "year", "make", "model", "plate"))).toEqual({
      unit: "primary",
      status: "primary",
      year: "secondary",
      make: "secondary",
      model: "hidden",
      plate: "hidden",
    });
    expect(DEFAULT_SECONDARY).toBe(2);
  });

  it("a column's own role wins; one chosen secondary or tertiary turns the defaults off for the rest", () => {
    const roles = phoneRoles([{ key: "load" }, { key: "status" }, { key: "customer" }, { key: "route", phone: "secondary" }, { key: "driver", phone: "tertiary" }, { key: "rate", phone: "primary" }]);
    expect(roles).toEqual({ load: "primary", status: "primary", customer: "hidden", route: "secondary", driver: "tertiary", rate: "primary" });
  });

  it("a chosen primary column joins the first one, which stays the name", () => {
    expect(phoneRoles([{ key: "a" }, { key: "b", phone: "primary" }, { key: "c" }])).toEqual({ a: "primary", b: "primary", c: "secondary" });
  });

  it("a column hidden on purpose stays hidden; Status may be moved", () => {
    expect(phoneRoles([{ key: "a" }, { key: "status", phone: "secondary" }, { key: "c", phone: "hidden" }])).toEqual({ a: "primary", status: "secondary", c: "hidden" });
  });
});

const FILTERS: FilterDef[] = [
  { key: "status", label: "Status", type: "enum", options: [{ value: "a", label: "A" }] },
  { key: "ref", label: "Reference", type: "text" },
  { key: "pickup", label: "Pickup", type: "date" },
];
const state = (over: Partial<GridState> = {}): GridState => ({ tab: null, sort: null, filters: { enums: {}, texts: {}, dates: {} }, q: "", page: 1, id: null, ...over });

describe("activeFilterCount (the Filters button's badge)", () => {
  it("counts each filter in use once; the search and the sort are not filters", () => {
    expect(activeFilterCount(FILTERS, state({ q: "tql", sort: { key: "x", dir: "asc" } }))).toBe(0);
    expect(activeFilterCount(FILTERS, state({ filters: { enums: { status: ["a"] }, texts: {}, dates: {} } }))).toBe(1);
    expect(
      activeFilterCount(FILTERS, state({ filters: { enums: { status: ["a", "b"] }, texts: { ref: "12" }, dates: { pickup: { from: null, to: "2026-11-30" } } } })),
    ).toBe(3);
  });
  it("ignores an empty value and a filter the list does not offer", () => {
    expect(activeFilterCount(FILTERS, state({ filters: { enums: { status: [], other: ["x"] }, texts: { ref: "" }, dates: {} } }))).toBe(0);
  });
});

describe("isCustomSort", () => {
  it("is false for the default order and true for any other", () => {
    const schema = { defaultSort: { key: "pickup", dir: "desc" } as const };
    expect(isCustomSort(schema, { sort: { key: "pickup", dir: "desc" } })).toBe(false);
    expect(isCustomSort(schema, { sort: { key: "pickup", dir: "asc" } })).toBe(true);
    expect(isCustomSort(schema, { sort: { key: "rate", dir: "desc" } })).toBe(true);
    expect(isCustomSort({}, { sort: null })).toBe(false);
    expect(isCustomSort({}, { sort: { key: "rate", dir: "asc" } })).toBe(true);
  });
});
