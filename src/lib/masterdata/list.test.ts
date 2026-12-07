import { parseGridState } from "@/lib/grid/url-state";
import { macSearchTexts, TRUCK_FILTERS, TRUCK_LIST, truckFilters } from "@/lib/trucks/list";
import { clampPage, exportHref, gridSchemaFor, planList, sanitizeSearch, statusTabs, type ListSpec } from "./list";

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
      overlaps: [],
      isNull: [],
      or: 'unit_number.ilike."%10,4)%",vin.ilike."%10,4)%",plate_number.ilike."%10,4)%",make.ilike."%10,4)%",model.ilike."%10,4)%",vendor.ilike."%10,4)%",eld_mac_address.ilike."%10,4)%",toll_device_number.ilike."%10,4)%"',
      anyOf: [],
      range: [],
      order: [
        { column: "unit_number", ascending: false },
        { column: "id", ascending: true },
      ],
    });
  });

  it("0032: an ownership filter of presets and the room's own names matches either", () => {
    const own = "00000000-0000-4000-8000-0000000000aa";
    const filters = truckFilters([{ id: own, label: "Lease to own", archived: false }]);
    const s2 = gridSchemaFor(TRUCK_LIST, filters);
    expect(planList(TRUCK_LIST, parseGridState({ "f.ownership": own }, s2))).toMatchObject({ in: [["ownership_option_id", [own]]], anyOf: [] });
    expect(planList(TRUCK_LIST, parseGridState({ "f.ownership": "owned" }, s2))).toMatchObject({ in: [["ownership", ["owned"]]], anyOf: [] });
    expect(planList(TRUCK_LIST, parseGridState({ "f.ownership": `owned,${own}` }, s2))).toMatchObject({
      in: [],
      anyOf: [`ownership.in.(owned),ownership_option_id.in.(${own})`],
    });
    // A name the room does not have is dropped by the grid parser.
    expect(planList(TRUCK_LIST, parseGridState({ "f.ownership": UUID }, s2)).in).toEqual([]);
    expect(filters[0].type === "enum" && filters[0].options.map((o) => o.label)).toEqual(["Owned", "Financed", "Operating lease", "Trip lease", "Owner-operator", "Lease to own"]);
  });

  it("0032: an ELD MAC address is found however its separators were typed", () => {
    expect(macSearchTexts("001a2b")).toEqual(["00:1A:2B", "0:01:A2:B"]);
    expect(macSearchTexts("00-1a-2b")).toEqual(["00:1A:2B", "0:01:A2:B"]);
    expect(macSearchTexts("1a2b3")).toEqual(["1A:2B:3", "1:A2:B3"]);
    for (const q of ["Volvo", "1", "0010", "001a2b3c4d5e6f"]) expect(macSearchTexts(q).length > 0, q).toBe(q === "0010");
    const or = planList(TRUCK_LIST, parseGridState({ q: "001a2b" }, schema)).or!;
    expect(or).toContain('eld_mac_address.ilike."%001a2b%"');
    expect(or).toContain('eld_mac_address.ilike."%00:1A:2B%"');
    expect(or).toContain('eld_mac_address.ilike."%0:01:A2:B%"');
    // A query that is not a MAC adds nothing.
    expect(planList(TRUCK_LIST, parseGridState({ q: "Volvo" }, schema)).or!.split(",")).toHaveLength(TRUCK_LIST.search.length);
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

  it("search text cannot break out of the or() expression: it is one quoted value (src/lib/grid/search.test.ts)", () => {
    expect(sanitizeSearch(` a,b(c)*d%e\\f"g'h `)).toBe(`a,b(c)d%e\\f"g'h`);
    expect(sanitizeSearch("x".repeat(80))).toHaveLength(60);
    expect(planList(TRUCK_LIST, parseGridState({ q: "1_0" }, schema)).or).toContain('unit_number.ilike."%1\\\\_0%"');
  });

  it("a query of only stripped characters is no search, and the box is cleared (QA MON-5)", () => {
    const st = parseGridState({ q: " ** " }, schema);
    expect(st.q).toBe("");
    expect(planList(TRUCK_LIST, st).or).toBeNull();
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

// ── Phase 2 Task 2: date ranges and "in" tabs ──
describe("date-range filters and in-tabs (Phase 2)", () => {
  const spec: ListSpec = {
    source: "load_list",
    select: "id",
    tabs: { all: { label: "All", archived: false } },
    defaultTab: "all",
    search: [],
    sort: { pickup: "first_pickup_at" },
    defaultSort: { key: "pickup", dir: "desc" },
    filters: { pickup: { column: "first_pickup_at" }, status: { column: "status" } },
  };
  const schema = gridSchemaFor(spec, [
    { key: "pickup", label: "Pickup", type: "date" },
    { key: "status", label: "Status", type: "enum", options: [{ value: "booked", label: "Booked" }] },
  ]);

  it("contract values: a day of the room's zone, half-open in UTC", () => {
    expect(planList(spec, parseGridState({ "f.pickup": "2026-11-16..2026-11-22" }, schema), { tz: "America/Chicago" }).range).toEqual([
      ["first_pickup_at", { gte: "2026-11-16T06:00:00.000Z", lt: "2026-11-23T06:00:00.000Z" }],
    ]);
    expect(planList(spec, parseGridState({ "f.pickup": "2026-11-01.." }, schema), { tz: "America/Chicago" }).range).toEqual([
      ["first_pickup_at", { gte: "2026-11-01T05:00:00.000Z" }],
    ]); // CDT that morning
    expect(planList(spec, parseGridState({ "f.pickup": "2026-13-01..2026-13-02" }, schema), { tz: "America/Chicago" }).range).toEqual([]); // the grid parser drops it
    expect(
      planList({ ...spec, tabs: { t: { label: "T", archived: false, in: { status: ["a", "b"] } } }, defaultTab: "t" }, parseGridState({}, schema), { tz: "America/Chicago" }).in,
    ).toEqual([["status", ["a", "b"]]]);
  });

  it("only an end date: everything before the next local midnight", () => {
    expect(planList(spec, parseGridState({ "f.pickup": "..2026-11-22" }, schema), { tz: "America/Chicago" }).range).toEqual([
      ["first_pickup_at", { lt: "2026-11-23T06:00:00.000Z" }],
    ]);
  });

  it("the fall-back day is 25 hours long, the spring-forward day 23 (Chicago)", () => {
    const one = (from: string, tz: string) => planList(spec, parseGridState({ "f.pickup": `${from}..${from}` }, schema), { tz }).range[0][1];
    const hours = (r: { gte?: string; lt?: string }) => (Date.parse(r.lt!) - Date.parse(r.gte!)) / 3_600_000;
    expect(one("2026-11-01", "America/Chicago")).toEqual({ gte: "2026-11-01T05:00:00.000Z", lt: "2026-11-02T06:00:00.000Z" });
    expect(hours(one("2026-11-01", "America/Chicago"))).toBe(25);
    expect(one("2027-03-14", "America/Chicago")).toEqual({ gte: "2027-03-14T06:00:00.000Z", lt: "2027-03-15T05:00:00.000Z" });
    expect(hours(one("2027-03-14", "America/Chicago"))).toBe(23);
    expect(hours(one("2026-11-16", "America/Chicago"))).toBe(24);
  });

  it("zones without daylight saving: every day 24 hours (Arizona, Hawaii)", () => {
    const one = (from: string, tz: string) => planList(spec, parseGridState({ "f.pickup": `${from}..${from}` }, schema), { tz }).range[0][1];
    expect(one("2026-11-01", "America/Phoenix")).toEqual({ gte: "2026-11-01T07:00:00.000Z", lt: "2026-11-02T07:00:00.000Z" });
    expect(one("2027-03-14", "America/Phoenix")).toEqual({ gte: "2027-03-14T07:00:00.000Z", lt: "2027-03-15T07:00:00.000Z" });
    expect(one("2027-03-14", "Pacific/Honolulu")).toEqual({ gte: "2027-03-14T10:00:00.000Z", lt: "2027-03-15T10:00:00.000Z" });
  });

  it("the last day of a month and of a year roll over", () => {
    expect(planList(spec, parseGridState({ "f.pickup": "2026-12-31..2026-12-31" }, schema), { tz: "America/New_York" }).range).toEqual([
      ["first_pickup_at", { gte: "2026-12-31T05:00:00.000Z", lt: "2027-01-01T05:00:00.000Z" }],
    ]);
    expect(planList(spec, parseGridState({ "f.pickup": "2028-02-29..2028-02-29" }, schema), { tz: "America/New_York" }).range[0][1].lt).toBe("2028-03-01T05:00:00.000Z");
  });

  it("tab in-entries come before filter in-entries; both sit beside eq", () => {
    const s2: ListSpec = { ...spec, tabs: { t: { label: "T", archived: false, eq: { billing_status: "billed" }, in: { status: ["delivered"] } } }, defaultTab: "t" };
    const p = planList(s2, parseGridState({ "f.status": "booked" }, schema), { tz: "America/Chicago" });
    expect(p.in).toEqual([
      ["status", ["delivered"]],
      ["status", ["booked"]],
    ]);
    expect(p.eq).toEqual([["billing_status", "billed"]]);
  });

  it("a date filter without a zone is a programming error; lists without a date filter need none", () => {
    expect(() => planList(spec, parseGridState({ "f.pickup": "2026-11-16..2026-11-22" }, schema))).toThrow(RangeError);
    expect(planList(spec, parseGridState({}, schema)).range).toEqual([]);
  });

  it("the plan's in-lists are copies: changing them cannot change the spec", () => {
    const s2: ListSpec = { ...spec, tabs: { t: { label: "T", archived: false, in: { status: ["a"] } } }, defaultTab: "t" };
    const p = planList(s2, parseGridState({}, schema));
    p.in[0][1].push("z");
    expect(s2.tabs.t.in).toEqual({ status: ["a"] });
  });
});
