import { describe, expect, it } from "vitest";
import { accountingExportHref, accountingHref, parseAccountingState } from "./screen";

describe("the Accounting screen's URL state", () => {
  it("reads the tab, the search and the page; anything else falls back", () => {
    expect(parseAccountingState({})).toEqual({ tab: "ready", q: "", page: 1 });
    expect(parseAccountingState({ tab: "billed", q: "  TQL ", page: "3" })).toEqual({ tab: "billed", q: "TQL", page: 3 });
    expect(parseAccountingState({ tab: "nope", page: "0" })).toEqual({ tab: "ready", q: "", page: 1 });
    expect(parseAccountingState({ tab: ["paid", "void"], page: "2x" })).toEqual({ tab: "paid", q: "", page: 1 });
    expect(parseAccountingState({ q: "x".repeat(300) }).q).toHaveLength(100);
  });

  it("writes links without the defaults; a new tab or search starts on page 1", () => {
    const s = { tab: "billed" as const, q: "Echo", page: 2 };
    expect(accountingHref(s)).toBe("/accounting?tab=billed&q=Echo&page=2");
    expect(accountingHref(s, { tab: "ready" })).toBe("/accounting?q=Echo");
    expect(accountingHref(s, { q: "" })).toBe("/accounting?tab=billed");
    expect(accountingHref({ tab: "ready", q: "", page: 1 })).toBe("/accounting");
    expect(accountingHref(s, { page: 3 })).toBe("/accounting?tab=billed&q=Echo&page=3");
  });

  it("the export follows the tab and the search, for invoice tabs only", () => {
    expect(accountingExportHref({ tab: "paid", q: "a&b", page: 4 })).toBe("/accounting/export?tab=paid&q=a%26b");
    expect(accountingExportHref({ tab: "void", q: "", page: 1 })).toBe("/accounting/export?tab=void");
    expect(accountingExportHref({ tab: "ready", q: "", page: 1 })).toBeNull();
  });
});
