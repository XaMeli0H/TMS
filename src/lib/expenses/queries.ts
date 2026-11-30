import "server-only";
import { isUuid } from "@/lib/shell/choices";
import { readAll, readPage } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { ExpenseOption, FuelCardOpenLine, UnitExpenseKind, UnitExpenseListRow } from "@/types/database";
import type { ExpenseCsvRow } from "./csv";
import { EXPENSES_PAGE_SIZE } from "./model";
import type { ExpenseFilters } from "./screen";

// Reads of truck expenses (Phase 11), as the signed-in user: the view's own
// gate (accounting:view) applies. Every read is bound to the active room
// (.eq("organization_id", …) or p_org); lists are paged with an explicit
// order ending in the id (the day, newest first, then the id); sums over
// every row go through readAll. Archived expenses are left out. A failed
// read throws (the page's error boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[expenses] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}
const failed = (what: string) => (e: unknown) => fail(what, { message: e instanceof Error ? e.message : String(e) });

/** The filters as PostgREST conditions on the expense's own columns (kind, truck, day range). */
type Conditions = { eq: [string, string][]; gte: [string, string][]; lte: [string, string][] };
function conditions(f: ExpenseFilters): Conditions {
  const c: Conditions = { eq: [], gte: [], lte: [] };
  if (f.kind) c.eq.push(["kind", f.kind]);
  if (f.truck) c.eq.push(["truck_id", f.truck]);
  if (f.from) c.gte.push(["occurred_on", f.from]);
  if (f.to) c.lte.push(["occurred_on", f.to]);
  return c;
}
export type ExpensesPage = { rows: UnitExpenseListRow[]; total: number; page: number; pageSize: number };

/** One page of the Expenses tab with its filters: the newest day first, then the id. */
export async function getExpenses(organizationId: string, f: ExpenseFilters, page: number): Promise<ExpensesPage> {
  const supabase = await createClient();
  const c = conditions(f);
  const r = await readPage(page, EXPENSES_PAGE_SIZE, (from, to) => {
    let q = supabase.from("unit_expense_list").select("*", { count: "exact" }).eq("organization_id", organizationId).is("archived_at", null);
    for (const [k, v] of c.eq) q = q.eq(k, v);
    for (const [k, v] of c.gte) q = q.gte(k, v);
    for (const [k, v] of c.lte) q = q.lte(k, v);
    return q.order("occurred_on", { ascending: false }).order("id", { ascending: true }).range(from, to);
  });
  if (r.error) fail("expenses read", r.error);
  return { rows: r.rows as UnitExpenseListRow[], total: r.total, page: r.page, pageSize: EXPENSES_PAGE_SIZE };
}

export type ExpenseSumRow = { kind: UnitExpenseKind; amount_cents: number; gallons: number | null };

/** Every live expense of the filters (kind, amount, gallons) for the totals line, not one page. */
export async function getExpenseSums(organizationId: string, f: ExpenseFilters): Promise<ExpenseSumRow[]> {
  const supabase = await createClient();
  const c = conditions(f);
  return readAll<ExpenseSumRow>((from, to) => {
    let q = supabase.from("unit_expenses").select("id, kind, amount_cents, gallons").eq("organization_id", organizationId).is("archived_at", null);
    for (const [k, v] of c.eq) q = q.eq(k, v);
    for (const [k, v] of c.gte) q = q.gte(k, v);
    for (const [k, v] of c.lte) q = q.lte(k, v);
    return q.order("id", { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: ExpenseSumRow[] | null; error: { message: string } | null }>;
  }).catch(failed("expense totals read"));
}

const CSV_COLUMNS =
  "id, occurred_on, truck_unit_number, driver_number, driver_name, kind, vendor, state, gallons, amount_cents, load_number, odometer_mi, notes, source, external_ref";

/** Every live expense of the filters for the CSV, in the tab's order. */
export async function getExpensesForExport(organizationId: string, f: ExpenseFilters): Promise<ExpenseCsvRow[]> {
  const supabase = await createClient();
  const c = conditions(f);
  return readAll<ExpenseCsvRow>((from, to) => {
    let q = supabase.from("unit_expense_list").select(CSV_COLUMNS).eq("organization_id", organizationId).is("archived_at", null);
    for (const [k, v] of c.eq) q = q.eq(k, v);
    for (const [k, v] of c.gte) q = q.gte(k, v);
    for (const [k, v] of c.lte) q = q.lte(k, v);
    return q
      .order("occurred_on", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: ExpenseCsvRow[] | null; error: { message: string } | null }>;
  }).catch(failed("expense export read"));
}

/** One live expense of the room (the edit dialog); null when it is not there or archived. */
export async function getExpense(organizationId: string, id: string): Promise<UnitExpenseListRow | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("unit_expense_list").select("*").eq("organization_id", organizationId).eq("id", id).is("archived_at", null).maybeSingle();
  if (error) fail("expense read", error);
  return (data as UnitExpenseListRow | null) ?? null;
}

/** The room's trucks and drivers for the form and the truck filter (archived ones marked). */
export async function getExpenseOptions(organizationId: string): Promise<{ trucks: ExpenseOption[]; drivers: ExpenseOption[] }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("expense_options", { p_org: organizationId });
  if (error) fail("expense options read", error);
  const rows = (data ?? []) as ExpenseOption[];
  return { trucks: rows.filter((r) => r.kind === "truck"), drivers: rows.filter((r) => r.kind === "driver") };
}

/** A truck's live expenses from `from` to `to` (kind and amount), for its card. */
export async function getTruckExpenseSums(organizationId: string, truckId: string, from: string, to: string): Promise<{ kind: UnitExpenseKind; amount_cents: number }[]> {
  if (!isUuid(truckId)) return [];
  const supabase = await createClient();
  return readAll<{ kind: UnitExpenseKind; amount_cents: number }>((a, b) =>
    supabase
      .from("unit_expenses")
      .select("id, kind, amount_cents")
      .eq("organization_id", organizationId)
      .eq("truck_id", truckId)
      .is("archived_at", null)
      .gte("occurred_on", from)
      .lte("occurred_on", to)
      .order("id", { ascending: true })
      .range(a, b) as unknown as PromiseLike<{ data: { kind: UnitExpenseKind; amount_cents: number }[] | null; error: { message: string } | null }>,
  ).catch(failed("truck expenses read"));
}

/** Every open fuel card line of the room (no expense, not dismissed), by unit label, day and id (migration 0043). */
export async function getOpenFuelLines(organizationId: string): Promise<FuelCardOpenLine[]> {
  const supabase = await createClient();
  return readAll<FuelCardOpenLine>((from, to) =>
    supabase
      .from("fuel_card_lines")
      .select("id, external_ref, occurred_on, kind, unit_label, driver_name, vendor, city, state, gallons, amount_cents, file_name")
      .eq("organization_id", organizationId)
      .is("expense_id", null)
      .is("archived_at", null)
      .order("unit_label", { ascending: true })
      .order("occurred_on", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: FuelCardOpenLine[] | null; error: { message: string } | null }>,
  ).catch(failed("open fuel lines read"));
}
