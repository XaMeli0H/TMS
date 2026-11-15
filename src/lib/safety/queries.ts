import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { pageRange } from "@/lib/grid/query";
import type { FilterDef, GridState } from "@/lib/grid/types";
import { clampPage, sanitizeSearch } from "@/lib/masterdata/list";
import { EXPORT_CAP } from "@/lib/masterdata/run-list";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { AccidentListRow, ComplianceItem, ComplianceOwnerType, ExpirationRow } from "@/types/database";
import { DEFAULT_EXPIRATION_TAB, EXPIRATION_FILTER_COLUMNS, EXPIRATION_SEARCH, EXPIRATION_SORT, EXPIRATION_TABS, isExpirationTab, tabRange, type ExpirationTab } from "./expirations";
import { ACCIDENT_LIST_COLUMNS } from "./list";

// Reads of the Safety screens (Phase 7), as the signed-in user: the views'
// own gate (safety:view, migration 0012) and RLS apply. Every read is bound to
// the active room (.eq("organization_id", …)); lists are paged with an
// explicit order ending in the id; growing tables read in full go through
// readAll. A failed read throws (the page's error boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[safety] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

const EXPIRATION_COLUMNS = "id, organization_id, source, item_id, owner_type, owner_id, owner_name, owner_number, kind, title, expires_on, note, updated_at";

/** The part of the PostgREST builder the expirations query uses. */
interface Query extends PromiseLike<{ data: unknown[] | null; error: DbError | null; count: number | null }> {
  eq(column: string, value: string): Query;
  in(column: string, values: string[]): Query;
  gte(column: string, value: string): Query;
  lte(column: string, value: string): Query;
  or(filters: string): Query;
  order(column: string, o: { ascending: boolean }): Query;
  range(from: number, to: number): Query;
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * The expirations of the room under a tab, the filters and the search (no
 * order, no range). Synchronous on purpose: a builder is a thenable, so it
 * must never pass through `await` before it is complete.
 */
function expirationsQuery(supabase: Supabase, organizationId: string, tab: ExpirationTab, state: Pick<GridState, "filters" | "q">, today: string, opts: { columns: string; head?: boolean }): Query {
  let q = supabase.from("compliance_expirations").select(opts.columns, { count: "exact", head: opts.head ?? false }).eq("organization_id", organizationId) as unknown as Query;
  const r = tabRange(tab, today);
  if (r.from) q = q.gte("expires_on", r.from);
  if (r.to) q = q.lte("expires_on", r.to);
  for (const [key, column] of Object.entries(EXPIRATION_FILTER_COLUMNS)) {
    const values = Object.hasOwn(state.filters.enums, key) ? state.filters.enums[key] : undefined;
    if (values?.length) q = q.in(column, values);
  }
  const s = sanitizeSearch(state.q);
  if (s) q = q.or(EXPIRATION_SEARCH.map((c) => `${c}.ilike.%${s}%`).join(","));
  return q;
}

function ordered(q: Query, state: Pick<GridState, "sort">): Query {
  const sort = state.sort && Object.hasOwn(EXPIRATION_SORT, state.sort.key) ? state.sort : { key: "expires", dir: "asc" as const };
  const column = EXPIRATION_SORT[sort.key as keyof typeof EXPIRATION_SORT];
  let r = q.order(column, { ascending: sort.dir === "asc" });
  // Ties: the soonest date, then the owner, then the id (a stable page order).
  if (column !== "expires_on") r = r.order("expires_on", { ascending: true });
  if (column !== "owner_name") r = r.order("owner_name", { ascending: true });
  return r.order("id", { ascending: true });
}

const tabOf = (state: GridState): ExpirationTab => (isExpirationTab(state.tab) ? state.tab : DEFAULT_EXPIRATION_TAB);

/**
 * One page of the expirations list with its total and the page shown (a page
 * past the end shows the last one), or (export) every row, refused with
 * too_many_rows above EXPORT_CAP. `today` is todayIn(room zone).
 */
export async function listExpirations(organizationId: string, state: GridState, today: string, range: { page: number } | "all"): Promise<{ rows: ExpirationRow[]; total: number; page: number }> {
  const tab = tabOf(state);
  const supabase = await createClient();
  const count = () => expirationsQuery(supabase, organizationId, tab, state, today, { columns: "id", head: true });
  const rowsQuery = () => expirationsQuery(supabase, organizationId, tab, state, today, { columns: EXPIRATION_COLUMNS });
  if (range === "all") {
    const head = await count();
    if (head.error) fail("expirations count", head.error);
    if ((head.count ?? 0) > EXPORT_CAP) throw new ActionError("too_many_rows");
    const rows = await readAll<unknown>((from, to) => ordered(rowsQuery(), state).range(from, to));
    return { rows: rows as ExpirationRow[], total: rows.length, page: 1 };
  }
  const read = (page: number) => {
    const { from, to } = pageRange(page);
    return ordered(rowsQuery(), state).range(from, to);
  };
  let res = await read(range.page);
  // An offset past the end (PGRST103) or an empty page with rows before it: show the last page.
  if (res.error?.code === "PGRST103" || (!res.error && (res.data ?? []).length === 0 && (res.count ?? 0) > 0 && range.page > 1)) {
    const head = await count();
    if (head.error) fail("expirations count", head.error);
    const shown = clampPage(range.page, head.count ?? 0);
    if ((head.count ?? 0) === 0) return { rows: [], total: 0, page: 1 };
    res = await read(shown);
    if (res.error) fail("expirations read", res.error);
    return { rows: (res.data ?? []) as ExpirationRow[], total: res.count ?? 0, page: shown };
  }
  if (res.error) fail("expirations read", res.error);
  return { rows: (res.data ?? []) as ExpirationRow[], total: res.count ?? 0, page: range.page };
}

/** Rows per tab of the expirations list, without filters and search. */
export async function expirationTabCounts(organizationId: string, today: string): Promise<Record<ExpirationTab, number>> {
  const none = { filters: { enums: {}, texts: {}, dates: {} }, q: "" };
  const supabase = await createClient();
  const entries = await Promise.all(
    EXPIRATION_TABS.map(async ({ key }) => {
      const { count, error } = await expirationsQuery(supabase, organizationId, key, none, today, { columns: "id", head: true });
      if (error) fail(`${key} count`, error);
      return [key, count ?? 0] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<ExpirationTab, number>;
}

/** One row of the expirations list in the active room, or null. */
export async function getExpiration(organizationId: string, id: string): Promise<ExpirationRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("compliance_expirations").select(EXPIRATION_COLUMNS).eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("expiration read", error);
  return (data as ExpirationRow | null) ?? null;
}

const OWNER_COLUMN: Record<ComplianceOwnerType, "driver_id" | "truck_id" | "trailer_id"> = { driver: "driver_id", truck: "truck_id", trailer: "trailer_id" };

/** The live compliance items of one driver, truck or trailer of the active room, soonest first (a card's Compliance section). */
export async function listOwnerItems(organizationId: string, ownerType: ComplianceOwnerType, ownerId: string): Promise<ComplianceItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("compliance_items")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("owner_type", ownerType)
    .eq(OWNER_COLUMN[ownerType], ownerId)
    .is("archived_at", null)
    .order("expires_on", { ascending: true })
    .order("id", { ascending: true })
    .limit(100);
  if (error) fail("compliance items read", error);
  return (data ?? []) as ComplianceItem[];
}

/** One compliance item of the active room (live or archived), or null. */
export async function getComplianceItem(organizationId: string, id: string): Promise<ComplianceItem | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("compliance_items").select("*").eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("compliance item read", error);
  return (data as ComplianceItem | null) ?? null;
}

export type Option = { value: string; label: string };

/**
 * The live drivers (not terminated), trucks and trailers of the active room
 * the user can see (each module's own view right), by name and number: the
 * owners a compliance item and an accident may name.
 */
export async function listCrewOptions(organizationId: string): Promise<{ drivers: Option[]; trucks: Option[]; trailers: Option[] }> {
  const supabase = await createClient();
  const [drivers, trucks, trailers] = await Promise.all([
    readAll<{ id: string; first_name: string; last_name: string; driver_number: string }>((from, to) =>
      supabase
        .from("drivers")
        .select("id, first_name, last_name, driver_number")
        .eq("organization_id", organizationId)
        .is("archived_at", null)
        .neq("status", "terminated")
        .order("last_name", { ascending: true })
        .order("first_name", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    readAll<{ id: string; unit_number: string }>((from, to) =>
      supabase.from("trucks").select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).order("unit_number", { ascending: true }).order("id", { ascending: true }).range(from, to),
    ),
    readAll<{ id: string; unit_number: string }>((from, to) =>
      supabase.from("trailers").select("id, unit_number").eq("organization_id", organizationId).is("archived_at", null).order("unit_number", { ascending: true }).order("id", { ascending: true }).range(from, to),
    ),
  ]);
  return {
    drivers: drivers.map((d) => ({ value: d.id, label: `${d.first_name} ${d.last_name} · ${d.driver_number}` })),
    trucks: trucks.map((t) => ({ value: t.id, label: t.unit_number })),
    trailers: trailers.map((t) => ({ value: t.id, label: t.unit_number })),
  };
}

/** One accident of the active room from accident_list (live or archived), or null. */
export async function getAccident(organizationId: string, id: string): Promise<AccidentListRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("accident_list").select(ACCIDENT_LIST_COLUMNS).eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("accident read", error);
  return (data as unknown as AccidentListRow | null) ?? null;
}

/**
 * The accidents list's filters in the active room: the driver (every driver
 * named by one of its accidents, archived ones too, by name) and the period
 * (the accident's day in the room's zone).
 */
export async function accidentFilters(organizationId: string): Promise<FilterDef[]> {
  const supabase = await createClient();
  const rows = await readAll<{ id: string; driver_id: string; driver_name: string | null }>((from, to) =>
    supabase.from("accident_list").select("id, driver_id, driver_name").eq("organization_id", organizationId).not("driver_id", "is", null).order("id", { ascending: true }).range(from, to),
  );
  const names = new Map<string, string>();
  for (const r of rows) if (!names.has(r.driver_id)) names.set(r.driver_id, r.driver_name ?? "Driver");
  const options = [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
  return [
    { key: "driver", label: "Driver", type: "enum", options },
    { key: "period", label: "Date", type: "date" },
  ];
}

/** The live load of the active room with this number (as typed, upper-cased), or null. Read with the user's loads right. */
export async function findLoadByNumber(organizationId: string, loadNumber: string): Promise<{ id: string; load_number: string } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("loads").select("id, load_number").eq("organization_id", organizationId).eq("load_number", loadNumber).is("archived_at", null).maybeSingle();
  if (error) fail("load lookup", error);
  return (data as { id: string; load_number: string } | null) ?? null;
}
