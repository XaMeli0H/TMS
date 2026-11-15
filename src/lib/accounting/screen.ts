// The Accounting screen's URL state (Phase 5, task 4): the tab, the quick
// search and the page, read from the query and written back into links.
// Pure.
import { DEFAULT_ACCOUNTING_TAB, isAccountingTab, type AccountingTab } from "./model";

export const ACCOUNTING_PATH = "/accounting";
/** The search box's limit; a longer query is cut. */
export const MAX_ACCOUNTING_SEARCH = 100;

export type AccountingState = { tab: AccountingTab; q: string; page: number };

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The state of a request's query: an unknown tab is Ready to bill, a bad page is 1. */
export function parseAccountingState(sp: Params): AccountingState {
  const tab = first(sp.tab);
  const q = (first(sp.q) ?? "").trim().slice(0, MAX_ACCOUNTING_SEARCH);
  const page = first(sp.page) ?? "";
  return { tab: isAccountingTab(tab) ? tab : DEFAULT_ACCOUNTING_TAB, q, page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1 };
}

function query(s: AccountingState, withPage: boolean): string {
  const u = new URLSearchParams();
  if (s.tab !== DEFAULT_ACCOUNTING_TAB) u.set("tab", s.tab);
  if (s.q !== "") u.set("q", s.q);
  if (withPage && s.page > 1) u.set("page", String(s.page));
  const text = u.toString();
  return text === "" ? "" : `?${text}`;
}

/** A link to the screen with `patch` applied; a change of tab or search goes back to page 1. */
export function accountingHref(s: AccountingState, patch: Partial<AccountingState> = {}): string {
  const reset = patch.tab !== undefined || patch.q !== undefined;
  const next = { ...s, ...(reset ? { page: 1 } : {}), ...patch };
  return `${ACCOUNTING_PATH}${query(next, true)}`;
}

/** The CSV of the tab with its search (every page), or null on Ready to bill, which lists loads, not invoices. */
export function accountingExportHref(s: AccountingState): string | null {
  if (s.tab === "ready") return null;
  return `${ACCOUNTING_PATH}/export${query(s, false)}`;
}
