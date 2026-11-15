import "server-only";
import { sanitizeSearch } from "@/lib/masterdata/list";
import { isUuid } from "@/lib/shell/choices";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/accounting/dates";
import type { AssetType, RepairOrderEventView, RepairOrderListRow, RepairUnitOption } from "@/types/database";
import type { RepairCsvRow } from "./csv";
import { parseUnitKey } from "./form";
import { MAINTENANCE_PAGE_SIZE, MAINTENANCE_TABS, TAB_STATUSES, UNIT_COST_MONTHS, UNIT_RECENT_COMPLETED, type MaintenanceTab } from "./model";
import { maintenanceTotals, type MaintenanceState, type MaintenanceTotals } from "./screen";

// Reads of the maintenance screens (Phase 8), as the signed-in user: the
// views' own gates (maintenance:view) and RLS apply. Every read is bound to
// the active room (.eq("organization_id", …)), lists are paged with an
// explicit order ending in the id, and reads of every row go through
// readAll. A failed read throws (the page's error boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[maintenance] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}
const failed = (what: string) => (e: unknown) => fail(what, { message: e instanceof Error ? e.message : String(e) });

/** Search: the number, the problem, the vendor, the unit, the vendor's invoice, who reported it. */
const SEARCH = ["ro_number", "problem", "vendor", "unit_number", "vendor_invoice_number", "reported_by"] as const;

/** The PostgREST `or` of a search, or null without one. Characters PostgREST reads as syntax are dropped. */
function searchOr(q: string): string | null {
  const s = sanitizeSearch(q);
  return s === "" ? null : SEARCH.map((c) => `${c}.ilike.%${s}%`).join(",");
}

type Filters = Pick<MaintenanceState, "tab" | "q" | "unit" | "kind" | "urgency">;

/** What the filters and orders call on PostgREST's filter builder (it returns itself). */
interface Chain {
  eq(column: string, value: string): Chain;
  in(column: string, values: readonly string[]): Chain;
  or(filter: string): Chain;
  order(column: string, opts: { ascending: boolean }): Chain;
}

/** The tab's states, the unit, kind and urgency filters and the search, on a query already bound to the room. */
function filtered<Q>(query: Q, f: Filters): Q {
  let q = (query as unknown as Chain).in("status", TAB_STATUSES[f.tab]);
  const unit = parseUnitKey(f.unit);
  if (unit) q = q.eq("unit_type", unit.type).eq("unit_id", unit.id);
  if (f.kind !== "") q = q.eq("kind", f.kind);
  if (f.urgency !== "") q = q.eq("urgency", f.urgency);
  const or = searchOr(f.q);
  if (or) q = q.or(or);
  return q as unknown as Q;
}

/** The tab's order: Open by urgency then the oldest report first; Completed by completion, newest first; the others by report, newest first. */
type Order = readonly [column: string, ascending: boolean][];
const ORDER: Record<MaintenanceTab, Order> = {
  open: [["urgency_rank", true], ["reported_on", true], ["ro_number", true]],
  completed: [["completed_on", false], ["ro_number", false]],
  cancelled: [["reported_on", false], ["ro_number", false]],
  all: [["reported_on", false], ["ro_number", false]],
};

/** The tab's order, ending in the id. */
function ordered<Q>(query: Q, tab: MaintenanceTab): Q {
  let q = query as unknown as Chain;
  for (const [c, ascending] of ORDER[tab]) q = q.order(c, { ascending });
  return q.order("id", { ascending: true }) as unknown as Q;
}

export type MaintenancePage = { rows: RepairOrderListRow[]; total: number; page: number; pageSize: number };

/** One page of a tab with its search and filters. */
export async function getRepairOrders(organizationId: string, s: MaintenanceState): Promise<MaintenancePage> {
  const supabase = await createClient();
  const p = Number.isInteger(s.page) && s.page >= 1 ? s.page : 1;
  const [from, to] = [(p - 1) * MAINTENANCE_PAGE_SIZE, p * MAINTENANCE_PAGE_SIZE - 1];
  const query = filtered(supabase.from("repair_order_list").select("*", { count: "exact" }).eq("organization_id", organizationId), s);
  const { data, error, count } = await ordered(query, s.tab).range(from, to);
  if (error) fail("repair orders read", error);
  return { rows: (data ?? []) as RepairOrderListRow[], total: count ?? 0, page: p, pageSize: MAINTENANCE_PAGE_SIZE };
}

/** How many repair orders each tab holds (the tab labels), with the filters and search on screen. */
export async function getRepairTabCounts(organizationId: string, s: MaintenanceState): Promise<Record<MaintenanceTab, number>> {
  const supabase = await createClient();
  const out = {} as Record<MaintenanceTab, number>;
  for (const { key } of MAINTENANCE_TABS) {
    const res = await filtered(supabase.from("repair_order_list").select("id", { count: "exact", head: true }).eq("organization_id", organizationId), { ...s, tab: key });
    if (res.error) fail(`${key} count`, res.error);
    out[key] = res.count ?? 0;
  }
  return out;
}

/** The totals line of a tab with its search and filters, over every row (not one page). */
export async function getRepairTotals(organizationId: string, s: MaintenanceState): Promise<MaintenanceTotals> {
  const supabase = await createClient();
  const rows = await readAll<{ total_cents: number | null }>((from, to) =>
    filtered(supabase.from("repair_order_list").select("id, total_cents").eq("organization_id", organizationId), s)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch(failed("repair totals read"));
  return maintenanceTotals(rows);
}

const CSV_COLUMNS =
  "id, ro_number, unit_type, unit_number, problem, kind, urgency, status, reported_by, reported_on, vendor, scheduled_on, completed_on, odometer_mi, parts_cents, labor_cents, total_cents, vendor_invoice_number, urgency_rank";

/** Every repair order of a tab with its search and filters, for the CSV export, in the tab's order. */
export async function getRepairOrdersForExport(organizationId: string, s: MaintenanceState): Promise<RepairCsvRow[]> {
  const supabase = await createClient();
  return readAll<RepairCsvRow>(
    (from, to) =>
      ordered(filtered(supabase.from("repair_order_list").select(CSV_COLUMNS).eq("organization_id", organizationId), s), s.tab).range(from, to) as unknown as PromiseLike<{
        data: RepairCsvRow[] | null;
        error: { message: string } | null;
      }>,
  ).catch(failed("repair export read"));
}

/** One repair order of the room; null when it is not there. */
export async function getRepairOrder(organizationId: string, id: string): Promise<RepairOrderListRow | null> {
  if (!isUuid(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("repair_order_list").select("*").eq("organization_id", organizationId).eq("id", id).maybeSingle();
  if (error) fail("repair order read", error);
  return (data as RepairOrderListRow | null) ?? null;
}

/** A repair order's history, newest first (a few changes each; at most 200). */
export async function getRepairEvents(organizationId: string, id: string): Promise<RepairOrderEventView[]> {
  if (!isUuid(id)) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("repair_order_event_list")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("repair_order_id", id)
    .order("occurred_at", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  if (error) fail("repair history read", error);
  return (data ?? []) as RepairOrderEventView[];
}

/** The trucks and trailers a repair order may name (the form's picker, the unit filter). */
export async function getRepairUnits(organizationId: string): Promise<RepairUnitOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("repair_unit_options", { p_org: organizationId });
  if (error) fail("repair units read", error);
  return (data ?? []) as RepairUnitOption[];
}

export type UnitRepairs = {
  /** Reported, scheduled or in service: the most urgent first. */
  open: RepairOrderListRow[];
  /** The latest completed ones (UNIT_RECENT_COMPLETED). */
  recent: RepairOrderListRow[];
  /** What completed work cost over the last 12 months (completed on or after today minus a year), and how many. */
  year: MaintenanceTotals;
};

/** A truck's or trailer's repair orders for its card: the open ones, the latest completed, the 12 months' cost. */
export async function getUnitRepairs(organizationId: string, type: AssetType, unitId: string, today: string): Promise<UnitRepairs> {
  if (!isUuid(unitId)) return { open: [], recent: [], year: { count: 0, total_cents: 0 } };
  const supabase = await createClient();
  const base = () => supabase.from("repair_order_list").select("*").eq("organization_id", organizationId).eq("unit_type", type).eq("unit_id", unitId);
  // A unit has a handful of open repair orders at a time.
  const open = await base()
    .in("status", TAB_STATUSES.open)
    .order("urgency_rank", { ascending: true })
    .order("reported_on", { ascending: true })
    .order("id", { ascending: true })
    .limit(50);
  if (open.error) fail("unit open repairs read", open.error);
  const recent = await base()
    .eq("status", "completed")
    .order("completed_on", { ascending: false })
    .order("ro_number", { ascending: false })
    .order("id", { ascending: true })
    .limit(UNIT_RECENT_COMPLETED);
  if (recent.error) fail("unit completed repairs read", recent.error);
  const since = addDays(today, -Math.round((UNIT_COST_MONTHS * 365) / 12));
  const yearRows = await readAll<{ total_cents: number | null }>((from, to) =>
    supabase
      .from("repair_order_list")
      .select("id, total_cents")
      .eq("organization_id", organizationId)
      .eq("unit_type", type)
      .eq("unit_id", unitId)
      .eq("status", "completed")
      .gte("completed_on", since)
      .order("id", { ascending: true })
      .range(from, to),
  ).catch(failed("unit repair cost read"));
  return { open: (open.data ?? []) as RepairOrderListRow[], recent: (recent.data ?? []) as RepairOrderListRow[], year: maintenanceTotals(yearRows) };
}
