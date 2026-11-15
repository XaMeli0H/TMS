import { dateRangeText, filterSchemas, gridHref, parseGridState } from "./url-state";
import { pageRange } from "./query";
import type { GridSchema } from "./types";

const schema = {
  tabs: ["active", "booked"],
  defaultTab: "active",
  sortable: ["pickup", "rate"],
  filters: [
    { key: "status", type: "enum", values: ["loaded", "at_shipper", "late"] },
    { key: "customer", type: "text" },
    { key: "pickup", type: "date" },
  ],
  defaultSort: { key: "pickup", dir: "asc" },
} as const satisfies GridSchema;
const UUID = "3f2b8c1e-9d4a-4b6e-8a1c-0e5d7f9a2b34";
const NO_FILTERS = { enums: {}, texts: {}, dates: {} };
const parse = (p: Record<string, string | string[] | undefined>) => parseGridState(p, schema);

describe("parseGridState", () => {
  it("ignores garbage and falls back to the default view", () => {
    expect(parse({ sort: "drop table", page: "-3", "f.status": "", tab: "nope", "f.hack": "x" })).toEqual({
      tab: "active",
      sort: { key: "pickup", dir: "asc" },
      filters: NO_FILTERS,
      q: "",
      page: 1,
      id: null,
    });
  });

  it("reads sort, page, filters, q and a uuid id", () => {
    expect(parse({ sort: "-rate", page: "2", "f.status": "loaded,at_shipper", q: " tql ", id: "abc" })).toMatchObject({
      sort: { key: "rate", dir: "desc" },
      page: 2,
      filters: { enums: { status: ["loaded", "at_shipper"] } },
      q: "tql",
      id: null,
    });
    expect(parse({ id: UUID }).id).toBe(UUID);
  });

  it("drops enum values outside the list, dedupes and takes repeated parameters", () => {
    expect(parse({ "f.status": ["loaded, nope", "late,loaded,,x"] }).filters.enums).toEqual({ status: ["loaded", "late"] });
    expect(parse({ "f.status": "nope,\u0000" }).filters.enums).toEqual({});
  });

  it("keeps a text whole, trimmed and bounded", () => {
    expect(parse({ "f.customer": "  Acme, Inc.  " }).filters.texts).toEqual({ customer: "Acme, Inc." });
    expect(parse({ "f.customer": "x".repeat(500) }).filters.texts.customer).toHaveLength(100);
    expect(parse({ "f.customer": "   " }).filters.texts).toEqual({});
  });

  it("accepts open-ended date ranges and rejects bad ones", () => {
    expect(parse({ "f.pickup": "2026-03-01.." }).filters.dates).toEqual({ pickup: { from: "2026-03-01", to: null } });
    expect(parse({ "f.pickup": "..2026-03-01" }).filters.dates).toEqual({ pickup: { from: null, to: "2026-03-01" } });
    expect(parse({ "f.pickup": "2026-03-01..2026-03-01" }).filters.dates).toEqual({ pickup: { from: "2026-03-01", to: "2026-03-01" } });
    for (const bad of ["2026-02-30..2026-03-01", "..", "", "2026-3-1..", "a..b", "2026-03-01", "2026-03-01..2026-03-02..2026-03-03", "2026-13-01.."]) {
      expect(parse({ "f.pickup": bad }).filters.dates, bad).toEqual({});
    }
  });

  it("combines two plain date inputs of a form without JavaScript", () => {
    expect(parse({ "f.pickup.from": "2026-03-01", "f.pickup.to": "" }).filters.dates).toEqual({ pickup: { from: "2026-03-01", to: null } });
    expect(parse({ "f.pickup.from": "", "f.pickup.to": "" }).filters.dates).toEqual({});
    expect(parse({ "f.pickup.from": "2026-03-05", "f.pickup.to": "2026-03-01" }).filters.dates).toEqual({ pickup: { from: "2026-03-01", to: "2026-03-05" } });
  });

  it("reads a reversed range the right way round, and writes it back corrected", () => {
    const s = parse({ "f.pickup": "2026-11-20..2026-11-10" });
    expect(s.filters.dates).toEqual({ pickup: { from: "2026-11-10", to: "2026-11-20" } });
    expect(gridHref("/loads", schema, s, { q: "x" })).toContain("f.pickup=2026-11-10..2026-11-20");
  });

  it("does not let prototype keys through", () => {
    const s = parseGridState({ "f.__proto__": "x", sort: "constructor" }, { ...schema, filters: [{ key: "__proto__", type: "text" }] });
    expect(Object.keys(s.filters.texts)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(parse({ sort: "constructor" }).sort).toEqual({ key: "pickup", dir: "asc" });
  });

  it("has no tab or sort when the schema defines none", () => {
    expect(parseGridState({ tab: "active", sort: "rate" }, { sortable: [], filters: [] })).toMatchObject({ tab: null, sort: null });
  });

  it("bounds page and q", () => {
    expect(parse({ page: "1e9" }).page).toBe(1);
    expect(parse({ page: "7" }).page).toBe(7);
    expect(parse({ q: "x".repeat(500) }).q).toHaveLength(100);
  });
});

describe("gridHref", () => {
  const base = parse({ page: "3" });

  it("changing the tab keeps nothing but the tab (and omits the default tab)", () => {
    expect(gridHref("/loads", schema, base, { tab: "booked" })).toBe("/loads?tab=booked");
    const busy = parse({ tab: "active", sort: "-rate", "f.status": "loaded", "f.customer": "x", q: "x", page: "4", id: UUID });
    expect(gridHref("/loads", schema, busy, { tab: "booked" })).toBe("/loads?tab=booked");
    expect(gridHref("/loads", schema, busy, { tab: "active" })).toBe("/loads");
  });

  it("omits the default sort and emits a non-default one", () => {
    expect(gridHref("/loads", schema, base, { page: 1 })).toBe("/loads");
    expect(gridHref("/loads", schema, base, { sort: { key: "pickup", dir: "asc" } })).toBe("/loads");
    expect(gridHref("/loads", schema, base, { sort: { key: "pickup", dir: "desc" } })).toBe("/loads?sort=-pickup");
    expect(gridHref("/loads", schema, base, { sort: { key: "rate", dir: "asc" } })).toBe("/loads?sort=rate");
    expect(gridHref("/loads", schema, base, { sort: null })).toBe("/loads");
  });

  it("resets the page when sort, filters or q change, not for page or id", () => {
    const s = parse({ tab: "booked", page: "3", sort: "-rate" });
    expect(gridHref("/loads", schema, s, { filters: { ...s.filters, enums: { status: ["loaded", "late"] } } })).toBe("/loads?tab=booked&sort=-rate&f.status=loaded,late");
    expect(gridHref("/loads", schema, s, { q: "tql corp" })).toBe("/loads?tab=booked&sort=-rate&q=tql+corp");
    expect(gridHref("/loads", schema, s, { page: 4 })).toBe("/loads?tab=booked&sort=-rate&page=4");
    expect(gridHref("/loads", schema, s, { id: UUID })).toBe(`/loads?tab=booked&sort=-rate&page=3&id=${UUID}`);
  });

  it("writes dates as from..to and drops empty values", () => {
    const f = { ...NO_FILTERS, dates: { pickup: { from: "2026-03-01", to: null } } };
    expect(gridHref("/loads", schema, base, { filters: f })).toBe("/loads?f.pickup=2026-03-01..");
    expect(gridHref("/loads", schema, base, { filters: { enums: { status: [] }, texts: {}, dates: { pickup: { from: null, to: null } } } })).toBe("/loads");
  });

  it("round-trips a text with a comma as one string", () => {
    const s = parse({ "f.customer": "Acme, Inc." });
    const href = gridHref("/loads", schema, s, { q: "" });
    expect(href).toBe("/loads?f.customer=Acme%2C+Inc.");
    const query = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(parse(query).filters.texts).toEqual({ customer: "Acme, Inc." });
  });

  it("round-trips every filter kind", () => {
    const s = parse({ "f.status": "late,loaded", "f.customer": "A&B = C?", "f.pickup": "2026-03-01..2026-03-31", q: "x y" });
    const href = gridHref("/loads", schema, s, {});
    expect(parse(Object.fromEntries(new URL(href, "http://x").searchParams))).toEqual(s);
  });
});

describe("text cleaning", () => {
  const roundTrip = (params: Record<string, string>) => {
    const s = parse(params);
    const href = gridHref("/loads", schema, s, {});
    const again = parse(Object.fromEntries(new URL(href, "http://x").searchParams));
    expect(again).toEqual(s);
    return s;
  };

  it("does not cut an emoji in half at the limit (text and q)", () => {
    const value = "x".repeat(99) + "\u{1F600}";
    const s = roundTrip({ "f.customer": value, q: value });
    expect(s.filters.texts.customer).toBe(value);
    expect(s.q).toBe(value);
    const over = roundTrip({ "f.customer": value + "\u{1F600}", q: value + "\u{1F600}" });
    expect(over.q).toBe(value);
    expect(Array.from(over.filters.texts.customer)).toHaveLength(100);
  });

  it("removes lone surrogates anywhere", () => {
    const s = roundTrip({ "f.customer": "a\ud83dB", q: "\ude00c" });
    expect(s.filters.texts.customer).toBe("aB");
    expect(s.q).toBe("c");
    expect(parse({ q: "\ud83d" }).q).toBe("");
    expect(() => gridHref("/loads", schema, parse({ "f.customer": "\ude00x\ud83d", q: "\u{1F600}\ud83d" }), {})).not.toThrow();
  });

  it("stays stable when the cut leaves trailing spaces", () => {
    roundTrip({ q: "x".repeat(98) + "  y" });
  });
});

describe("filterSchemas", () => {
  it("derives the schema from the display definitions", () => {
    expect(
      filterSchemas([
        { key: "status", label: "Status", type: "enum", options: [{ value: "a", label: "A" }] },
        { key: "customer", label: "Customer", type: "text" },
        { key: "pickup", label: "Pickup", type: "date" },
      ]),
    ).toEqual([{ key: "status", type: "enum", values: ["a"] }, { key: "customer", type: "text" }, { key: "pickup", type: "date" }]);
  });

  it("accepts an enum's hidden options from the URL like its options (the menu leaves them out)", () => {
    expect(filterSchemas([{ key: "d", label: "D", type: "enum", options: [{ value: "a", label: "A" }], hiddenOptions: [{ value: "z", label: "Z · inactive" }] }])).toEqual([
      { key: "d", type: "enum", values: ["a", "z"] },
    ]);
  });

  it("throws on an enum option whose value contains a comma (outside production)", () => {
    expect(() => filterSchemas([{ key: "s", label: "S", type: "enum", options: [{ value: "a,b", label: "A" }] }])).toThrow(/comma/);
  });
});

describe("pageRange", () => {
  it("is zero-based and inclusive", () => {
    expect(pageRange(1)).toEqual({ from: 0, to: 49 });
    expect(pageRange(3)).toEqual({ from: 100, to: 149 });
  });
});

// Stream R (R-6): a date-range chip reads in the product's date format; the URL keeps ISO.
describe("dateRangeText", () => {
  it("writes each day as master data does, the URL's ISO never shows", () => {
    expect(dateRangeText({ from: "2026-11-09", to: "2026-11-13" })).toBe("Nov 9, 2026 – Nov 13, 2026");
    expect(dateRangeText({ from: "2026-11-09", to: null })).toBe("from Nov 9, 2026");
    expect(dateRangeText({ from: null, to: "2026-11-13" })).toBe("until Nov 13, 2026");
    expect(dateRangeText({ from: null, to: null })).toBe("");
    expect(dateRangeText(undefined)).toBe("");
  });
});
