import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { pageRange } from "@/lib/grid/query";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { ListPlan, ListSpec, TabRule } from "./list";

// Runs a ListPlan as the signed-in user (RLS decides the room and the rights).

/** The CSV export reads at most this many rows; a larger list is refused, never cut short. */
export const EXPORT_CAP = 10_000;

/** The part of the PostgREST builder a plan uses. The table is chosen at run time, so the generated row types cannot help here. */
interface Query extends PromiseLike<{ data: unknown[] | null; error: { message: string } | null; count: number | null }> {
  is(column: string, value: null): Query;
  not(column: string, op: string, value: null): Query;
  eq(column: string, value: string | boolean): Query;
  in(column: string, values: string[]): Query;
  or(filters: string): Query;
  order(column: string, o: { ascending: boolean }): Query;
  range(from: number, to: number): Query;
}

type SelectFrom = (source: string, columns: string, opts?: { count: "exact"; head?: boolean }) => Query;

/** The user's client as a (synchronous) builder factory: a builder is a thenable, so it must never pass through `await` before it is complete. */
async function selector(): Promise<SelectFrom> {
  const supabase = await createClient();
  return (source, columns, opts) => supabase.from(source).select(columns, opts) as unknown as Query;
}

function narrow(q: Query, p: Pick<ListPlan, "archived" | "eq" | "isNull"> & Partial<Pick<ListPlan, "in" | "or">>): Query {
  let r = p.archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
  for (const [c, v] of p.eq) r = r.eq(c, v);
  for (const c of p.isNull) r = r.is(c, null);
  for (const [c, v] of p.in ?? []) r = r.in(c, v);
  if (p.or) r = r.or(p.or);
  return r;
}

function fail(what: string, message: string): never {
  console.error(`[masterdata] ${what} failed:`, message);
  throw new Error(`${what} failed`);
}

/** One page of the list with the total, or (export) every row: refused with too_many_rows above EXPORT_CAP. */
export async function runList<Row>(plan: ListPlan, range: { page: number } | "all"): Promise<{ rows: Row[]; total: number }> {
  const selectFrom = await selector();
  const query = (count?: "exact") => {
    let q = narrow(selectFrom(plan.source, plan.select, count ? { count } : undefined), plan);
    for (const o of plan.order) q = q.order(o.column, { ascending: o.ascending });
    return q;
  };

  if (range === "all") {
    const head = await narrow(selectFrom(plan.source, "id", { count: "exact", head: true }), plan);
    if (head.error) fail(`count ${plan.source}`, head.error.message);
    if ((head.count ?? 0) > EXPORT_CAP) throw new ActionError("too_many_rows");
    const rows = await readAll<unknown>((from, to) => query().range(from, to));
    return { rows: rows as Row[], total: rows.length };
  }

  const { from, to } = pageRange(range.page);
  const { data, error, count } = await query("exact").range(from, to);
  if (error) fail(`list ${plan.source}`, error.message);
  return { rows: (data ?? []) as Row[], total: count ?? 0 };
}

/** Rows per tab (head counts), ignoring filters and search. */
export async function tabCounts(spec: ListSpec): Promise<Record<string, number>> {
  const selectFrom = await selector();
  const entries = await Promise.all(
    Object.entries(spec.tabs).map(async ([key, tab]: [string, TabRule]) => {
      const { count, error } = await narrow(selectFrom(spec.source, "id", { count: "exact", head: true }), {
        archived: tab.archived,
        eq: Object.entries(tab.eq ?? {}),
        isNull: tab.isNull ?? [],
      });
      if (error) fail(`count ${spec.source}`, error.message);
      return [key, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(entries);
}
