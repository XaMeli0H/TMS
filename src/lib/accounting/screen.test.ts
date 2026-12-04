import { describe, expect, it } from "vitest";
import { accountingExportHref, accountingHref, parseAccountingState, parseQboExportOptions, qboExportHref } from "./screen";

describe("the Accounting screen's URL state", () => {
  it("reads the tab, the search and the page; anything else falls back", () => {
    expect(parseAccountingState({})).toEqual({ tab: "ready", q: "", page: 1, qbo: null, factored: null });
    expect(parseAccountingState({ tab: "billed", q: "  TQL ", page: "3" })).toEqual({ tab: "billed", q: "TQL", page: 3, qbo: null, factored: null });
    // QA MON-5: a query with nothing to search is no search (the box is cleared); _ and % are kept, searched literally.
    expect(parseAccountingState({ q: " *** " }).q).toBe("");
    expect(parseAccountingState({ q: "INV_1%" }).q).toBe("INV_1%");
    expect(parseAccountingState({ tab: "nope", page: "0" })).toEqual({ tab: "ready", q: "", page: 1, qbo: null, factored: null });
    expect(parseAccountingState({ tab: ["paid", "void"], page: "2x" })).toEqual({ tab: "paid", q: "", page: 1, qbo: null, factored: null });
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
    // Papers complete lists loads too.
    expect(parseAccountingState({ tab: "papers" }).tab).toBe("papers");
    expect(accountingHref({ tab: "papers", q: "", page: 1 })).toBe("/accounting?tab=papers");
    expect(accountingExportHref({ tab: "papers", q: "", page: 1 })).toBeNull();
    expect(qboExportHref({ tab: "papers", q: "", page: 1 }, { includeExported: false, part: 1 })).toBeNull();
  });

  it("the Billed tab's Not exported yet filter: read on Billed only, kept in links, dropped on other tabs", () => {
    expect(parseAccountingState({ tab: "billed", qbo: "new" })).toEqual({ tab: "billed", q: "", page: 1, qbo: "new", factored: null });
    expect(parseAccountingState({ tab: "paid", qbo: "new" }).qbo).toBeNull();
    expect(parseAccountingState({ tab: "billed", qbo: "all" }).qbo).toBeNull();
    const s = { tab: "billed" as const, q: "", page: 3, qbo: "new" as const };
    expect(accountingHref(s)).toBe("/accounting?tab=billed&qbo=new&page=3");
    expect(accountingHref(s, { qbo: null, factored: null })).toBe("/accounting?tab=billed");
    expect(accountingHref(s, { tab: "paid" })).toBe("/accounting?tab=paid");
    expect(accountingExportHref(s)).toBe("/accounting/export?tab=billed&qbo=new");
  });

  it("the QuickBooks file follows the tab, search and filter; Include already exported and the file number are its own", () => {
    const billed = { tab: "billed" as const, q: "TQL", page: 2, qbo: null };
    expect(qboExportHref(billed, { includeExported: false, part: 1 })).toBe("/accounting/qbo-export?tab=billed&q=TQL");
    expect(qboExportHref(billed, { includeExported: true, part: 3 })).toBe("/accounting/qbo-export?tab=billed&q=TQL&include=exported&part=3");
    // The filter already says "not exported": the choice does not apply.
    expect(qboExportHref({ ...billed, qbo: "new" }, { includeExported: true, part: 1 })).toBe("/accounting/qbo-export?tab=billed&q=TQL&qbo=new");
    expect(qboExportHref({ tab: "paid", q: "", page: 1 }, { includeExported: false, part: 1 })).toBe("/accounting/qbo-export?tab=paid");
    expect(qboExportHref({ tab: "void", q: "", page: 1 }, { includeExported: true, part: 1 })).toBeNull();
    expect(qboExportHref({ tab: "ready", q: "", page: 1 }, { includeExported: true, part: 1 })).toBeNull();
    expect(parseQboExportOptions({ include: "exported", part: "2" })).toEqual({ includeExported: true, part: 2 });
    expect(parseQboExportOptions({ part: "0" })).toEqual({ includeExported: false, part: 1 });
    expect(parseQboExportOptions({ part: "x" })).toEqual({ includeExported: false, part: 1 });
  });
});

describe("the Factored filter", () => {
  it("works on Billed and Paid, is kept in links and exports, and resets the page", () => {
    const s = parseAccountingState({ tab: "paid", factored: "yes", page: "3" });
    expect(s.factored).toBe("yes");
    expect(parseAccountingState({ tab: "billed", factored: "no" }).factored).toBe("no");
    expect(parseAccountingState({ tab: "billed", factored: "x" }).factored).toBeNull();
    expect(parseAccountingState({ tab: "void", factored: "yes" }).factored).toBeNull();
    expect(accountingHref(s, { factored: "no" })).toBe("/accounting?tab=paid&factored=no");
    expect(accountingHref(s, { tab: "billed" })).toBe("/accounting?tab=billed&factored=yes");
    expect(accountingExportHref(s)).toBe("/accounting/export?tab=paid&factored=yes");
  });
});
