// The list state of a grid lives in the URL (spec 5.7):
//   ?tab=active&sort=-pickup&f.status=at_shipper,loaded&f.customer=Acme%2C+Inc.&f.pickup=2026-03-01..2026-03-31&q=tql&page=2&id=<uuid>
// Everything read from the URL is validated against the screen's schema here, so
// the resulting GridState is safe for a query builder (see GridState).
import { formatDate } from "@/lib/format/datetime";
import { sanitizeSearch } from "./search";
import type { FilterDef, FilterSchema, GridSchema, GridState } from "./types";

type Params = Record<string, string | string[] | undefined>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_Q = 100;
const MAX_TEXT = 100;
const MAX_VALUES = 50;
const MAX_PAGE = 100000;

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
const has = (list: readonly string[] | undefined, v: string): boolean => !!list && list.includes(v);

/**
 * `s` without lone surrogates (they cannot be percent-encoded), trimmed, cut to at
 * most `max` code points (never in the middle of a character) and trimmed again.
 */
export function cleanText(s: string, max: number): string {
  let out = "";
  let n = 0;
  for (const ch of s.trim()) {
    const c = ch.codePointAt(0) ?? 0;
    if (c >= 0xd800 && c <= 0xdfff) continue;
    if (n === max) break;
    out += ch;
    n++;
  }
  return out.trim();
}

export function emptyFilters(): GridState["filters"] {
  return { enums: {}, texts: {}, dates: {} };
}

/** The schema side of the FilterDef list a screen declares for the UI. */
export function filterSchemas(defs: FilterDef[]): FilterSchema[] {
  for (const d of defs) {
    // An option with a comma could never be read back from `f.<key>=a,b`; catch it while developing.
    if (d.type === "enum" && process.env.NODE_ENV !== "production" && [...d.options, ...(d.hiddenOptions ?? [])].some((o) => o.value.includes(","))) {
      throw new Error(`filterSchemas: option value of "${d.key}" contains a comma`);
    }
  }
  // A hidden option is accepted from the URL like any other; only the menu leaves it out.
  return defs.map((d) => (d.type === "enum" ? { key: d.key, type: "enum", values: [...d.options, ...(d.hiddenOptions ?? [])].map((o) => o.value) } : { key: d.key, type: d.type }));
}

/**
 * A date filter's chip: "Nov 9, 2026 – Nov 13, 2026", "from Nov 9, 2026",
 * "until Nov 13, 2026", "" without a range — each day as master data writes
 * a plain date (formatDate); the URL keeps ISO (R-6). The range comes from
 * parseGridState, so each side is a real date.
 */
export function dateRangeText(r: { from: string | null; to: string | null } | undefined): string {
  if (!r) return "";
  const day = (v: string) => (isIsoDate(v) ? formatDate(v) : v);
  if (r.from && r.to) return `${day(r.from)} – ${day(r.to)}`;
  if (r.from) return `from ${day(r.from)}`;
  return r.to ? `until ${day(r.to)}` : "";
}

/** A real calendar date in YYYY-MM-DD form ("2026-02-30" is not one). */
export function isIsoDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/**
 * Both sides optional, at least one present, each a real date; otherwise null. A range whose end
 * is before its start is read the right way round (the filter's next link writes it corrected).
 */
function parseRange(from: string, to: string): { from: string | null; to: string | null } | null {
  const a = from.trim();
  const b = to.trim();
  if (!a && !b) return null;
  if ((a && !isIsoDate(a)) || (b && !isIsoDate(b))) return null;
  if (a && b && a > b) return { from: b, to: a };
  return { from: a || null, to: b || null };
}

function defineKey<T>(o: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}

export function parseGridState(searchParams: Params, schema: GridSchema): GridState {
  const rawTab = first(searchParams.tab);
  const tab = rawTab !== undefined && has(schema.tabs, rawTab) ? rawTab : (schema.defaultTab ?? null);

  let sort: GridState["sort"] = null;
  const rawSort = first(searchParams.sort);
  if (rawSort) {
    const dir = rawSort.startsWith("-") ? "desc" : "asc";
    const key = rawSort.replace(/^-/, "");
    if (has(schema.sortable, key)) sort = { key, dir };
  }
  if (!sort && schema.defaultSort) sort = { key: schema.defaultSort.key, dir: schema.defaultSort.dir };

  const filters = emptyFilters();
  for (const f of schema.filters) {
    const raw = searchParams[`f.${f.key}`];
    if (f.type === "enum") {
      const values: string[] = [];
      for (const part of (raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]).flatMap((s) => s.split(","))) {
        const v = part.trim();
        if (v && f.values.includes(v) && !values.includes(v)) values.push(v);
        if (values.length >= MAX_VALUES) break;
      }
      if (values.length) defineKey(filters.enums, f.key, values);
    } else if (f.type === "text") {
      const v = cleanText(first(raw) ?? "", MAX_TEXT);
      if (v) defineKey(filters.texts, f.key, v);
    } else {
      // "from..to" (a link), or the two plain inputs `f.<key>.from` and `f.<key>.to` (a form without JavaScript).
      let range: { from: string | null; to: string | null } | null = null;
      const one = first(raw);
      if (one !== undefined) {
        const parts = one.split("..");
        range = parts.length === 2 ? parseRange(parts[0], parts[1]) : null;
      } else {
        range = parseRange(first(searchParams[`f.${f.key}.from`]) ?? "", first(searchParams[`f.${f.key}.to`]) ?? "");
      }
      if (range) defineKey(filters.dates, f.key, range);
    }
  }

  // A query with nothing to search (only `*`, say) is no search: the box is cleared too (QA MON-5).
  const typed = cleanText(first(searchParams.q) ?? "", MAX_Q);
  const q = sanitizeSearch(typed) === "" ? "" : typed;

  const rawPage = first(searchParams.page);
  const n = rawPage !== undefined && /^\d{1,6}$/.test(rawPage) ? Number(rawPage) : 1;
  const page = n >= 1 && n <= MAX_PAGE ? n : 1;

  const rawId = first(searchParams.id);
  const id = rawId && UUID_RE.test(rawId) ? rawId : null;

  return { tab, sort, filters, q, page, id };
}

const enc = (s: string) => encodeURIComponent(s).replace(/%3A/gi, ":").replace(/%20/g, "+");

/**
 * Link to `pathname` with `patch` applied to `state`. Values equal to the schema's
 * defaults (tab, sort), empty values, page 1 and a null `id` are left out, so shared
 * links follow a changed default. Changing the tab starts a fresh view (no sort,
 * filters, search or open record); changing sort, filters or q returns to page 1
 * unless `page` is given. Text values are percent-encoded (a comma inside a text
 * is %2C); enum values are joined with a literal comma.
 */
export function gridHref(pathname: string, schema: GridSchema, state: GridState, patch: Partial<GridState>): string {
  let next: GridState = { ...state, ...patch };
  if ("tab" in patch) {
    next = { tab: patch.tab ?? null, sort: patch.sort ?? null, filters: patch.filters ?? emptyFilters(), q: patch.q ?? "", page: patch.page ?? 1, id: patch.id ?? null };
  } else if (("sort" in patch || "filters" in patch || "q" in patch) && !("page" in patch)) {
    next.page = 1;
  }

  const parts: string[] = [];
  if (next.tab && next.tab !== schema.defaultTab) parts.push(`tab=${enc(next.tab)}`);
  const d = schema.defaultSort;
  if (next.sort && !(d && d.key === next.sort.key && d.dir === next.sort.dir)) parts.push(`sort=${next.sort.dir === "desc" ? "-" : ""}${enc(next.sort.key)}`);
  for (const f of schema.filters) {
    if (f.type === "enum") {
      const v = next.filters.enums[f.key];
      if (v?.length) parts.push(`f.${enc(f.key)}=${v.map(enc).join(",")}`);
    } else if (f.type === "text") {
      const v = next.filters.texts[f.key];
      if (v) parts.push(`f.${enc(f.key)}=${enc(v)}`);
    } else {
      const v = next.filters.dates[f.key];
      if (v && (v.from || v.to)) parts.push(`f.${enc(f.key)}=${v.from ?? ""}..${v.to ?? ""}`);
    }
  }
  if (next.q) parts.push(`q=${enc(next.q)}`);
  if (next.page > 1) parts.push(`page=${next.page}`);
  if (next.id) parts.push(`id=${enc(next.id)}`);
  return parts.length ? `${pathname}?${parts.join("&")}` : pathname;
}

/** True when any filter or the search box narrows the list. */
export function hasActiveFilters(state: GridState): boolean {
  const f = state.filters;
  return state.q !== "" || Object.keys(f.enums).length > 0 || Object.keys(f.texts).length > 0 || Object.keys(f.dates).length > 0;
}
