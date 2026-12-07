import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { PAGE_SIZE, pageRange, type PageSize } from "@/lib/grid/query";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { clampPage, type ListPlan, type ListSpec, type TabRule } from "./list";

// Runs a ListPlan as the signed-in user. RLS decides what the user may see;
// the active room decides what is on screen: every query here is bound to
// `organizationId` (a member of two rooms, or a platform admin, would
// otherwise see rooms mixed). Proven by run-list.test.ts; the room scanner
// (src/lib/qa/room-scope.test.ts) allow-lists this file for its dynamic `.from()`.

/** The CSV export reads at most this many rows; a larger list is refused, never cut short. */
export const EXPORT_CAP = 10_000;

/** PostgREST's answer (HTTP 416) to an offset past the last row. */
const RANGE_NOT_SATISFIABLE = "PGRST103";

type PgError = { code?: string; message: string };

/** The part of the PostgREST builder a plan uses. The table is chosen at run time, so the generated row types cannot help here. */
interface Query extends PromiseLike<{ data: unknown[] | null; error: PgError | null; count: number | null }> {
  eq(column: string, value: string | boolean): Query;
  is(column: string, value: null): Query;
  not(column: string, op: string, value: null): Query;
  in(column: string, values: string[]): Query;
  overlaps(column: string, values: string[]): Query;
  gte(column: string, value: string): Query;
  lt(column: string, value: string): Query;
  or(filters: string): Query;
  order(column: string, o: { ascending: boolean; nullsFirst?: boolean }): Query;
  range(from: number, to: number): Query;
}

type RoomSelect = (source: string, columns: string, opts?: { count: "exact"; head?: boolean }) => Query;

/**
 * The user's client as a builder factory bound to the room. Synchronous on
 * purpose: a builder is a thenable, so it must never pass through `await`
 * before it is complete.
 */
async function roomSelect(organizationId: string): Promise<RoomSelect> {
  const supabase = await createClient();
  return (source, columns, opts) => (supabase.from(source).select(columns, opts) as unknown as Query).eq("organization_id", organizationId);
}

function narrow(q: Query, p: Pick<ListPlan, "archived" | "eq" | "isNull"> & Partial<Pick<ListPlan, "in" | "overlaps" | "or" | "anyOf" | "range">>): Query {
  let r = p.archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
  for (const [c, v] of p.eq) r = r.eq(c, v);
  for (const c of p.isNull) r = r.is(c, null);
  for (const [c, v] of p.in ?? []) r = r.in(c, v);
  for (const [c, v] of p.overlaps ?? []) r = r.overlaps(c, v);
  for (const [c, { gte, lt }] of p.range ?? []) {
    if (gte !== undefined) r = r.gte(c, gte);
    if (lt !== undefined) r = r.lt(c, lt);
  }
  if (p.or) r = r.or(p.or);
  // Each a separate or= parameter: PostgREST ANDs them with the search and every other filter.
  for (const expr of p.anyOf ?? []) r = r.or(expr);
  return r;
}

function fail(what: string, error: PgError): never {
  console.error(`[masterdata] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

/**
 * One page of the list with the total and the page actually shown, or (export)
 * every row, refused with too_many_rows above EXPORT_CAP.
 * A page past the end shows the last page, ordered as before (id as tie-breaker):
 * an offset above the total (PGRST103, no count) costs one count and one
 * re-query; an offset equal to the total (empty page with the count) one re-query.
 */
export async function runList<Row>(organizationId: string, plan: ListPlan, range: { page: number; size?: PageSize } | { first: number } | "all"): Promise<{ rows: Row[]; total: number; page: number }> {
  // The user's page size (spec 2026-12-01, B3); "all" is one page of at most 1,000 rows.
  const size: PageSize = typeof range === "object" && "page" in range ? (range.size ?? PAGE_SIZE) : PAGE_SIZE;
  const select = await roomSelect(organizationId);
  const query = (count?: "exact") => {
    let q = narrow(select(plan.source, plan.select, count ? { count } : undefined), plan);
    for (const o of plan.order) q = q.order(o.column, o.nullsLast ? { ascending: o.ascending, nullsFirst: false } : { ascending: o.ascending });
    return q;
  };
  const total = async () => {
    const head = await narrow(select(plan.source, "id", { count: "exact", head: true }), plan);
    if (head.error) fail(`count ${plan.source}`, head.error);
    return head.count ?? 0;
  };
  const page = async (n: number) => {
    const { from, to } = pageRange(n, size);
    return query("exact").range(from, to);
  };

  if (range === "all") {
    if ((await total()) > EXPORT_CAP) throw new ActionError("too_many_rows");
    const rows = await readAll<unknown>((from, to) => query().range(from, to));
    return { rows: rows as Row[], total: rows.length, page: 1 };
  }

  // `{ first: n }`: the first n rows of the ordered list with the total (a short block under a screen, not a pager).
  if ("first" in range) {
    const top = await query("exact").range(0, range.first - 1);
    if (top.error) fail(`list ${plan.source}`, top.error);
    return { rows: (top.data ?? []) as Row[], total: top.count ?? 0, page: 1 };
  }

  const requested = size === "all" ? 1 : range.page;
  let res = await page(requested);
  if (res.error && res.error.code !== RANGE_NOT_SATISFIABLE) fail(`list ${plan.source}`, res.error);
  const past = res.error !== null || ((res.data ?? []).length === 0 && (res.count ?? 0) > 0 && requested > 1);
  if (!past) return { rows: (res.data ?? []) as Row[], total: res.count ?? 0, page: requested };

  // Past the end: an offset above the total is PGRST103 without a count; an
  // offset equal to it is an empty page with the count. Either way, show the last page.
  const n = res.error ? await total() : (res.count ?? 0);
  const shown = clampPage(requested, n, size);
  if (n === 0) return { rows: [], total: 0, page: 1 };
  res = await page(shown);
  // Rows vanished since the count: show an empty first page rather than fail.
  if (res.error?.code === RANGE_NOT_SATISFIABLE || (!res.error && (res.data ?? []).length === 0)) return { rows: [], total: 0, page: 1 };
  if (res.error) fail(`list ${plan.source}`, res.error);
  return { rows: (res.data ?? []) as Row[], total: res.count ?? 0, page: shown };
}

/** Rows per tab of the active room (head counts), ignoring filters and search. */
export async function tabCounts(organizationId: string, spec: ListSpec): Promise<Record<string, number>> {
  const select = await roomSelect(organizationId);
  const entries = await Promise.all(
    Object.entries(spec.tabs).map(async ([key, tab]: [string, TabRule]) => {
      const { count, error } = await narrow(select(spec.source, "id", { count: "exact", head: true }), {
        archived: tab.archived,
        eq: Object.entries(tab.eq ?? {}),
        in: Object.entries(tab.in ?? {}).map(([c, v]) => [c, [...v]]),
        isNull: tab.isNull ?? [],
      });
      if (error) fail(`count ${spec.source}`, error);
      return [key, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** One live or archived row of the list's source by id, in the active room (the moved note); null when not visible. */
export async function readListRecord<Row>(organizationId: string, spec: ListSpec, id: string): Promise<Row | null> {
  const select = await roomSelect(organizationId);
  const { data, error } = await select(spec.source, spec.select).eq("id", id);
  if (error) fail(`record ${spec.source}`, error);
  return ((data ?? [])[0] as Row | undefined) ?? null;
}
