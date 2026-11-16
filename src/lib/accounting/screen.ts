// The Accounting screen's URL state (Phase 5, task 4): the tab, the quick
// search, the Billed tab's "Not exported yet" filter (QuickBooks file, 0022)
// and the page, read from the query and written back into links. Pure.
import { sanitizeSearch } from "@/lib/grid/search";
import { DEFAULT_ACCOUNTING_TAB, isAccountingTab, type AccountingTab } from "./model";

export const ACCOUNTING_PATH = "/accounting";
/** The search box's limit; a longer query is cut. */
export const MAX_ACCOUNTING_SEARCH = 100;

/** `qbo: "new"`: the Billed tab's invoices not yet in a QuickBooks file; null: every invoice. Other tabs have no such filter. */
export type AccountingState = { tab: AccountingTab; q: string; page: number; qbo?: "new" | null };

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The state of a request's query: an unknown tab is Ready to bill, a bad page is 1. */
export function parseAccountingState(sp: Params): AccountingState {
  const tab = first(sp.tab);
  // A query with nothing to search (only `*`, say) is no search: the box is cleared too (QA MON-5).
  const typed = (first(sp.q) ?? "").trim().slice(0, MAX_ACCOUNTING_SEARCH);
  const q = sanitizeSearch(typed) === "" ? "" : typed;
  const page = first(sp.page) ?? "";
  const t = isAccountingTab(tab) ? tab : DEFAULT_ACCOUNTING_TAB;
  return { tab: t, q, page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1, qbo: t === "billed" && first(sp.qbo) === "new" ? "new" : null };
}

function query(s: AccountingState, withPage: boolean): string {
  const u = new URLSearchParams();
  if (s.tab !== DEFAULT_ACCOUNTING_TAB) u.set("tab", s.tab);
  if (s.q !== "") u.set("q", s.q);
  if (s.tab === "billed" && s.qbo === "new") u.set("qbo", "new");
  if (withPage && s.page > 1) u.set("page", String(s.page));
  const text = u.toString();
  return text === "" ? "" : `?${text}`;
}

/** A link to the screen with `patch` applied; a change of tab or search goes back to page 1. */
export function accountingHref(s: AccountingState, patch: Partial<AccountingState> = {}): string {
  const reset = patch.tab !== undefined || patch.q !== undefined || patch.qbo !== undefined;
  const next = { ...s, ...(reset ? { page: 1 } : {}), ...patch };
  return `${ACCOUNTING_PATH}${query(next, true)}`;
}

/** The CSV of the tab with its search (every page), or null on Ready to bill, which lists loads, not invoices. */
export function accountingExportHref(s: AccountingState): string | null {
  if (s.tab === "ready") return null;
  return `${ACCOUNTING_PATH}/export${query(s, false)}`;
}

/** The QuickBooks file of an invoice tab (Billed, Paid) with its search and filter, or null on the others. */
export function qboExportHref(s: AccountingState, opts: { includeExported: boolean; part: number }): string | null {
  if (s.tab !== "billed" && s.tab !== "paid") return null;
  const u = new URLSearchParams(query(s, false).slice(1));
  if (opts.includeExported && s.qbo !== "new") u.set("include", "exported");
  if (opts.part > 1) u.set("part", String(opts.part));
  const text = u.toString();
  return `${ACCOUNTING_PATH}/qbo-export${text === "" ? "" : `?${text}`}`;
}

/** The QuickBooks route's options of a request's query: include=exported, and the file number (1 when absent or bad). */
export function parseQboExportOptions(sp: Params): { includeExported: boolean; part: number } {
  const part = first(sp.part) ?? "";
  return { includeExported: first(sp.include) === "exported", part: /^[1-9]\d{0,4}$/.test(part) ? Number(part) : 1 };
}
