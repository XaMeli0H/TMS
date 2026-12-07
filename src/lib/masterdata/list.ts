// One declarative description of an entity list (ListSpec), shared by the
// screen and its CSV export: the URL state (GridState) becomes a ListPlan, a
// plain description of the query that run-list.ts executes. Pure.
import type { StatusTone } from "@/components/ui/status-dot";
import { zonedTimeToUtc } from "@/lib/format/datetime";
import { PAGE_SIZE, lastPage, type PageSize } from "@/lib/grid/query";
import { likeContains, quotePostgrest, sanitizeSearch, searchOr } from "@/lib/grid/search";
import { isUuid } from "@/lib/shell/choices";
import { filterSchemas, gridHref } from "@/lib/grid/url-state";
import type { ColumnDef, FilterDef, GridSchema, GridState } from "@/lib/grid/types";

/** One value of an entity's status column, with its label and dot colour. */
export interface StatusOption<S extends string = string> {
  value: S;
  label: string;
  tone: StatusTone;
}

/** A tab: archived or live rows, narrowed by equalities, value lists (`in`, Phase 2) and IS NULL columns. */
export type TabRule = { label: string; archived: boolean; eq?: Record<string, string | boolean>; in?: Record<string, readonly string[]>; isNull?: string[] };

export interface ListSpec {
  /** Table or view read by the list and the export. */
  source: string;
  select: string;
  /** Tabs in display order (keys are the `tab` URL values). */
  tabs: Record<string, TabRule>;
  defaultTab: string;
  /** Text columns the search box looks in (ILIKE). */
  search: string[];
  /**
   * More texts to look for in one column, made from the query (0032: an ELD
   * MAC address typed without separators is also looked for in its stored
   * form, "001a2b" as "00:1A:2B"). Each is searched literally, like the query.
   */
  searchAlso?: Record<string, (query: string) => string[]>;
  /** What the search box says while empty, short ("Search loads"); "Search" without one. */
  searchPlaceholder?: string;
  /** What it searches and that Enter runs it: the box's accessible name and tooltip. */
  searchHint?: string;
  /** Sort key (= column key in the grid) → database column. */
  sort: Record<string, string>;
  defaultSort: { key: string; dir: "asc" | "desc" };
  /**
   * Sort keys whose column holds NULLs that belong at the end in either direction
   * (the board's position); `thenBy` is the column that orders the rows within the
   * NULLs and the ties (the id follows as the last tie-breaker).
   */
  nullsLast?: Record<string, { thenBy: string }>;
  /**
   * Filter key → column. An enum filter's values come from the screen's
   * FilterDef[]; a date filter (FilterDef type "date") becomes a half-open
   * range of instants covering whole days in the room's zone (planList's `tz`).
   * `optionColumn` (0032, fleet lists): the filter's uuid values are the
   * room's own names, kept in that column; the other values are presets of
   * `column`. Both kinds picked together match either.
   * `overlaps` (0053): the column is an array and any value picked must be in it (`.overlaps`, not `.in`).
   * `positive` (0047): any value picked keeps the rows whose whole-number column is above 0.
   */
  filters: Record<string, { column: string; optionColumn?: string; positive?: true; overlaps?: true }>;
}

export interface ListPlan {
  source: string;
  select: string;
  archived: boolean;
  eq: [string, string | boolean][];
  in: [string, string[]][];
  /** Array-column filters (`column && values`, the board's tags): a row matches when its array shares a value; [] when none. */
  overlaps: [string, string[]][];
  isNull: string[];
  or: string | null;
  /** Further or() expressions, each one ANDed with the rest (a filter of presets and the room's own names); [] when none. */
  anyOf: string[];
  /** Date filters: `column >= gte` and `column < lt` (either side may be absent); [] when none. */
  range: [string, { gte?: string; lt?: string }][];
  order: { column: string; ascending: boolean; nullsLast?: true }[];
}

/** What cells that depend on the room's calendar need: today ("YYYY-MM-DD") and the zone, both of the active room. */
export interface ListContext {
  today: string;
  tz: string;
  /** The viewer may edit the module: status cells become menus. Absent (the export) means no. */
  canEdit?: boolean;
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
    ...(spec.searchPlaceholder ? { searchPlaceholder: spec.searchPlaceholder } : {}),
    ...(spec.searchHint ? { searchHint: spec.searchHint } : {}),
  };
}

/** The search box's text and its PostgREST filter: src/lib/grid/search.ts (wildcards escaped, value quoted). */
export { sanitizeSearch } from "@/lib/grid/search";

/** "YYYY-MM-DD" → the next calendar day. */
function nextDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(t.getUTCFullYear()).padStart(4, "0")}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * The first instant of `date` in `tz`. US midnights always exist; a zone whose
 * clocks skip midnight starts the day at the first minute that exists.
 */
function startOfDay(date: string, tz: string): string {
  for (const t of ["00:00", "00:30", "01:00"]) {
    const u = zonedTimeToUtc(`${date}T${t}`, tz);
    if (u !== null) return u;
  }
  throw new RangeError(`No start of day for ${date} in ${tz}`);
}

/**
 * The query plan of `state`. Date filters need the room's zone (`opts.tz`):
 * from → `gte` the start of that day, to → `lt` the start of the next day,
 * so a day is 23, 24 or 25 hours as the zone's clocks say. A date filter
 * without a zone is a programming error (RangeError).
 */
export function planList(spec: ListSpec, state: GridState, opts: { tz?: string } = {}): ListPlan {
  const tab = (state.tab !== null && Object.hasOwn(spec.tabs, state.tab) ? spec.tabs[state.tab] : undefined) ?? spec.tabs[spec.defaultTab];
  const inList: [string, string[]][] = Object.entries(tab.in ?? {}).map(([c, v]) => [c, [...v]]);
  const overlaps: [string, string[]][] = [];
  const range: ListPlan["range"] = [];
  const anyOf: string[] = [];
  for (const [key, f] of Object.entries(spec.filters)) {
    const values = Object.hasOwn(state.filters.enums, key) ? state.filters.enums[key] : undefined;
    if (values?.length && f.positive) range.push([f.column, { gte: "1" }]);
    else if (values?.length && f.optionColumn) {
      // Listed values only (parseGridState): presets and option uuids, safe inside the expression.
      const ids = values.filter((v) => isUuid(v));
      const presets = values.filter((v) => !isUuid(v));
      if (ids.length === 0) inList.push([f.column, presets]);
      else if (presets.length === 0) inList.push([f.optionColumn, ids]);
      else anyOf.push(`${f.column}.in.(${presets.join(",")}),${f.optionColumn}.in.(${ids.join(",")})`);
    } else if (values?.length) (f.overlaps ? overlaps : inList).push([f.column, [...values]]);
    const dates = Object.hasOwn(state.filters.dates, key) ? state.filters.dates[key] : undefined;
    if (dates && (dates.from !== null || dates.to !== null)) {
      if (!opts.tz) throw new RangeError(`planList: date filter "${key}" needs the room's time zone`);
      const r: { gte?: string; lt?: string } = {};
      if (dates.from !== null) r.gte = startOfDay(dates.from, opts.tz);
      if (dates.to !== null) r.lt = startOfDay(nextDay(dates.to), opts.tz);
      range.push([f.column, r]);
    }
  }
  const sort = state.sort && Object.hasOwn(spec.sort, state.sort.key) ? state.sort : spec.defaultSort;
  const nulls = spec.nullsLast && Object.hasOwn(spec.nullsLast, sort.key) ? spec.nullsLast[sort.key] : undefined;
  const order: ListPlan["order"] = [{ column: spec.sort[sort.key], ascending: sort.dir === "asc", ...(nulls ? { nullsLast: true as const } : {}) }];
  if (nulls) order.push({ column: nulls.thenBy, ascending: sort.dir === "asc" });
  if (order[0].column !== "id") order.push({ column: "id", ascending: true });
  return {
    source: spec.source,
    select: spec.select,
    archived: tab.archived,
    eq: Object.entries(tab.eq ?? {}),
    in: inList,
    overlaps,
    isNull: [...(tab.isNull ?? [])],
    or: searchWithAlso(spec, state.q),
    anyOf,
    range,
    order,
  };
}

/** The search's or() over the list's columns, with the extra texts of `searchAlso`; null without a search. */
function searchWithAlso(spec: ListSpec, q: string): string | null {
  const base = searchOr(q, spec.search);
  if (base === null || !spec.searchAlso) return base;
  const s = sanitizeSearch(q);
  const extra = Object.entries(spec.searchAlso).flatMap(([column, texts]) => texts(s).map((t) => `${column}.ilike.${quotePostgrest(likeContains(t))}`));
  return [base, ...extra].join(",");
}

/** The page to show for `requested` when the list has `total` rows: a page past the end becomes the last page (page 1 when empty). */
export function clampPage(requested: number, total: number, size: PageSize = PAGE_SIZE): number {
  return Math.min(Math.max(1, requested), lastPage(total, size));
}

/** The CSV export of what the grid shows: same tab, filters, search and sort; all pages. */
export function exportHref(pathname: string, schema: GridSchema, state: GridState): string {
  return gridHref(`${pathname}/export`, schema, state, { page: 1, id: null });
}
