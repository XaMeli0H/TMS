// One declarative description of an entity list (ListSpec), shared by the
// screen and its CSV export: the URL state (GridState) becomes a ListPlan, a
// plain description of the query that run-list.ts executes. Pure.
import type { StatusTone } from "@/components/ui/status-dot";
import { lastPage } from "@/lib/grid/query";
import { filterSchemas, gridHref } from "@/lib/grid/url-state";
import type { ColumnDef, FilterDef, GridSchema, GridState } from "@/lib/grid/types";

/** One value of an entity's status column, with its label and dot colour. */
export interface StatusOption<S extends string = string> {
  value: S;
  label: string;
  tone: StatusTone;
}

/** A tab: archived or live rows, narrowed by equalities and IS NULL columns. */
export type TabRule = { label: string; archived: boolean; eq?: Record<string, string | boolean>; isNull?: string[] };

export interface ListSpec {
  /** Table or view read by the list and the export. */
  source: string;
  select: string;
  /** Tabs in display order (keys are the `tab` URL values). */
  tabs: Record<string, TabRule>;
  defaultTab: string;
  /** Text columns the search box looks in (ILIKE). */
  search: string[];
  /** Sort key (= column key in the grid) → database column. */
  sort: Record<string, string>;
  defaultSort: { key: string; dir: "asc" | "desc" };
  /** Enum filter key → column; its values come from the screen's FilterDef[]. */
  filters: Record<string, { column: string }>;
}

export interface ListPlan {
  source: string;
  select: string;
  archived: boolean;
  eq: [string, string | boolean][];
  in: [string, string[]][];
  isNull: string[];
  or: string | null;
  order: { column: string; ascending: boolean }[];
}

/** What cells that depend on the room's calendar need: today ("YYYY-MM-DD") and the zone, both of the active room. */
export interface ListContext {
  today: string;
  tz: string;
}

/** A column list, or a factory for lists whose cells depend on the room's date (expiry tones). */
export type ColumnsFor<Row> = ColumnDef<Row>[] | ((c: ListContext) => ColumnDef<Row>[]);

export function resolveColumns<Row>(columns: ColumnsFor<Row>, c: ListContext): ColumnDef<Row>[] {
  return typeof columns === "function" ? columns(c) : columns;
}

/** One tab per status (in the given order), then "all" (every live row), then "archived". */
export function statusTabs(options: readonly StatusOption[], column = "status"): Record<string, TabRule> {
  const tabs: Record<string, TabRule> = {};
  for (const o of options) tabs[o.value] = { label: o.label, archived: false, eq: { [column]: o.value } };
  tabs.all = { label: "All", archived: false };
  tabs.archived = { label: "Archived", archived: true };
  return tabs;
}

/** The grid schema of a list: the same for parseGridState, gridHref, DataGrid and the export route. */
export function gridSchemaFor(spec: ListSpec, filters: FilterDef[]): GridSchema {
  return {
    tabs: Object.keys(spec.tabs),
    defaultTab: spec.defaultTab,
    sortable: Object.keys(spec.sort),
    filters: filterSchemas(filters),
    defaultSort: spec.defaultSort,
  };
}

const SEARCH_MAX = 60;

/** The search text, safe to splice into a PostgREST or() expression: no , ( ) * % \ or quotes; trimmed; at most 60 characters. */
export function sanitizeSearch(q: string): string {
  return q
    .replace(/[,()*%\\"'`]/g, "")
    .trim()
    .slice(0, SEARCH_MAX)
    .trim();
}

export function planList(spec: ListSpec, state: GridState): ListPlan {
  const tab = (state.tab !== null && Object.hasOwn(spec.tabs, state.tab) ? spec.tabs[state.tab] : undefined) ?? spec.tabs[spec.defaultTab];
  const inList: [string, string[]][] = [];
  for (const [key, f] of Object.entries(spec.filters)) {
    const values = state.filters.enums[key];
    if (values?.length) inList.push([f.column, values]);
  }
  const q = sanitizeSearch(state.q);
  const sort = state.sort && Object.hasOwn(spec.sort, state.sort.key) ? state.sort : spec.defaultSort;
  const order = [{ column: spec.sort[sort.key], ascending: sort.dir === "asc" }];
  if (order[0].column !== "id") order.push({ column: "id", ascending: true });
  return {
    source: spec.source,
    select: spec.select,
    archived: tab.archived,
    eq: Object.entries(tab.eq ?? {}),
    in: inList,
    isNull: [...(tab.isNull ?? [])],
    or: q && spec.search.length ? spec.search.map((c) => `${c}.ilike.%${q}%`).join(",") : null,
    order,
  };
}

/** The page to show for `requested` when the list has `total` rows: a page past the end becomes the last page (page 1 when empty). */
export function clampPage(requested: number, total: number): number {
  return Math.min(Math.max(1, requested), lastPage(total));
}

/** The CSV export of what the grid shows: same tab, filters, search and sort; all pages. */
export function exportHref(pathname: string, schema: GridSchema, state: GridState): string {
  return gridHref(`${pathname}/export`, schema, state, { page: 1, id: null });
}
