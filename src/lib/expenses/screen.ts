// The Expenses tab's URL state (Phase 11): the filters (kind, truck, the
// period of the expense's day), the page, and the dialog open on it (`new`,
// or `edit=<id>`), read from the query and written back into links. Pure.
import { isCalendarDate } from "@/lib/accounting/dates";
import { isUuid } from "@/lib/shell/choices";
import type { UnitExpenseKind } from "@/types/database";
import { EXPENSES_PATH, isExpenseKind } from "./model";

export type ExpenseFilters = { kind: UnitExpenseKind | null; truck: string | null; from: string | null; to: string | null };
export type ExpensesState = ExpenseFilters & { page: number };
export type ExpensesPanel = { kind: "none" } | { kind: "new" } | { kind: "edit"; id: string };

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The state of a request's query: an unknown kind, truck or date is no filter; a reversed period is read the right way round; a bad page is 1. */
export function parseExpensesState(sp: Params): ExpensesState {
  const kind = first(sp.kind);
  const truck = first(sp.truck);
  let from = first(sp.from)?.trim() ?? "";
  let to = first(sp.to)?.trim() ?? "";
  if (!isCalendarDate(from)) from = "";
  if (!isCalendarDate(to)) to = "";
  if (from !== "" && to !== "" && from > to) [from, to] = [to, from];
  const page = first(sp.page) ?? "";
  return {
    kind: isExpenseKind(kind) ? kind : null,
    truck: isUuid(truck) ? truck.toLowerCase() : null,
    from: from === "" ? null : from,
    to: to === "" ? null : to,
    page: /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1,
  };
}

/** The dialog of the query: `new` (any value), or `edit=<uuid>`; edit wins. */
export function parseExpensesPanel(sp: Params): ExpensesPanel {
  const edit = first(sp.edit);
  if (isUuid(edit)) return { kind: "edit", id: edit.toLowerCase() };
  return first(sp.new) !== undefined ? { kind: "new" } : { kind: "none" };
}

function params(s: ExpensesState, withPage: boolean): URLSearchParams {
  const u = new URLSearchParams();
  if (s.kind) u.set("kind", s.kind);
  if (s.truck) u.set("truck", s.truck);
  if (s.from) u.set("from", s.from);
  if (s.to) u.set("to", s.to);
  if (withPage && s.page > 1) u.set("page", String(s.page));
  return u;
}

const withQuery = (path: string, u: URLSearchParams) => {
  const text = u.toString();
  return text === "" ? path : `${path}?${text}`;
};

/** A link to the tab with `patch` applied; a change of a filter goes back to page 1. */
export function expensesHref(s: ExpensesState, patch: Partial<ExpensesState> = {}): string {
  const reset = (["kind", "truck", "from", "to"] as const).some((k) => k in patch);
  const next = { ...s, ...(reset ? { page: 1 } : {}), ...patch };
  return withQuery(EXPENSES_PATH, params(next, true));
}

/** The tab with the add dialog open (or an edit dialog on expense `id`), keeping the list's filters and page. */
export function expenseDialogHref(s: ExpensesState, id?: string): string {
  const u = params(s, true);
  if (id) u.set("edit", id);
  else u.set("new", "1");
  return withQuery(EXPENSES_PATH, u);
}

/** The CSV of the filtered list (every page). */
export function expensesExportHref(s: ExpensesState): string {
  return withQuery(`${EXPENSES_PATH}/export`, params(s, false));
}

/** The tab filtered to one truck and a period (the truck card's link). */
export function truckExpensesHref(truckId: string, from: string, to: string): string {
  return expensesHref({ kind: null, truck: truckId, from, to, page: 1 });
}
