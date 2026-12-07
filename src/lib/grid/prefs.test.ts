vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

import type { ColumnDef } from "./types";
import { applyColumnPrefs, isTableKey, orderColumns, parseColumnPrefs } from "./prefs";

const col = (key: string, extra: Partial<ColumnDef<unknown>> = {}): ColumnDef<unknown> => ({ key, header: key, cell: () => null, ...extra });
const cols = [col("load", { hideable: false }), col("status"), col("customer"), col("rate", { defaultHidden: true })];
const keys = (c: ColumnDef<unknown>[]) => c.map((x) => x.key);

describe("applyColumnPrefs", () => {
  it("uses the declared order and hides defaultHidden without prefs", () => {
    expect(keys(applyColumnPrefs(cols, null))).toEqual(["load", "status", "customer"]);
  });

  it("keeps non-hideable columns, ignores unknown keys, appends new columns", () => {
    const out = applyColumnPrefs(cols, { order: ["customer", "ghost", "load"], hidden: ["load", "status", "ghost"], widths: { customer: 200, ghost: 90 } });
    // load cannot be hidden; status hidden; new columns (status, rate) come after the ordered ones; rate is hidden by default
    expect(keys(out)).toEqual(["customer", "load"]);
    expect(out[0].width).toBe(200);
  });

  it("shows a new column that is not defaultHidden", () => {
    const out = applyColumnPrefs(cols, { order: ["status"], hidden: [], widths: {} });
    expect(keys(out)).toEqual(["status", "load", "customer"]);
  });

  it("orderColumns returns hidden ones too", () => {
    expect(keys(orderColumns(cols, { order: ["rate"], hidden: [], widths: {} }))).toEqual(["rate", "load", "status", "customer"]);
  });
});

describe("parseColumnPrefs", () => {
  it("accepts a valid shape", () => {
    expect(parseColumnPrefs({ order: ["a"], hidden: ["b"], widths: { a: 120.4 } })).toEqual({ order: ["a"], hidden: ["b"], widths: { a: 120 } });
  });
  it.each([
    null,
    "x",
    [],
    { order: "a", hidden: [], widths: {} },
    { order: [1], hidden: [], widths: {} },
    { order: [], hidden: [], widths: { a: "9" } },
    { order: [], hidden: [], widths: { a: 5 } },
    { order: [], hidden: [], widths: { a: 99999 } },
    { order: ["x".repeat(65)], hidden: [], widths: {} },
    { order: Array.from({ length: 101 }, (_, i) => `k${i}`), hidden: [], widths: {} },
    JSON.parse('{"order":[],"hidden":[],"widths":{"__proto__":100}}'),
  ])("rejects %j", (bad) => {
    expect(parseColumnPrefs(bad)).toBeNull();
  });
});

describe("isTableKey", () => {
  it("accepts short slugs only", () => {
    expect(isTableKey("loads")).toBe(true);
    expect(isTableKey("load-board_2")).toBe(true);
    expect(isTableKey("")).toBe(false);
    expect(isTableKey("Loads")).toBe(false);
    expect(isTableKey("a".repeat(41))).toBe(false);
    expect(isTableKey("x;drop")).toBe(false);
  });
});

describe("a pinned column", () => {
  it("stays first whatever the saved order says", () => {
    const list = [col("truck", { pinned: true, hideable: false }), col("driver"), col("trailer")];
    const prefs = { order: ["driver", "trailer", "truck"], hidden: [], widths: {} };
    expect(keys(orderColumns(list, prefs))).toEqual(["truck", "driver", "trailer"]);
    expect(keys(applyColumnPrefs(list, prefs))).toEqual(["truck", "driver", "trailer"]);
  });
});

describe("parseTableSettings (spec 2026-12-01, B3)", () => {
  it("keeps a valid page size and drops the retired trailers toggle", async () => {
    const { parseTableSettings } = await import("./prefs");
    expect(parseTableSettings({ pageSize: 150, showTrailers: false })).toEqual({ pageSize: 150, collapsed: [] });
  });

  it("falls back to 50 rows", async () => {
    const { parseTableSettings } = await import("./prefs");
    expect(parseTableSettings({ pageSize: 3 })).toEqual({ pageSize: 50, collapsed: [] });
    expect(parseTableSettings(null)).toEqual({ pageSize: 50, collapsed: [] });
    expect(parseTableSettings([])).toEqual({ pageSize: 50, collapsed: [] });
  });

  it("keeps a valid collapsed list and drops a bad one", async () => {
    const { parseTableSettings } = await import("./prefs");
    expect(parseTableSettings({ collapsed: ["details", "notes"] }).collapsed).toEqual(["details", "notes"]);
    expect(parseTableSettings({ collapsed: [1] }).collapsed).toEqual([]);
    expect(parseTableSettings({ collapsed: [""] }).collapsed).toEqual([]);
    expect(parseTableSettings({ collapsed: ["x".repeat(65)] }).collapsed).toEqual([]);
    expect(parseTableSettings({ collapsed: Array.from({ length: 51 }, (_, i) => `k${i}`) }).collapsed).toEqual([]);
    expect(parseTableSettings({ collapsed: "details" }).collapsed).toEqual([]);
  });
});
