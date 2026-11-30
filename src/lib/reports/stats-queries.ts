import "server-only";
import { createClient } from "@/lib/supabase/server";
import type {
  StatsEnteredRow,
  StatsExpenseMonthRow,
  StatsDeliveringFuelRow,
  StatsExpenseRow,
  StatsMaintenanceRow,
  StatsMovedBy,
  StatsMovedRow,
  StatsOwnershipRow,
  StatsSalesRow,
  StatsTrucksHourRow,
  StatsWeeklyRow,
} from "@/types/database";
import type { DateRange } from "./period";

// Reads of the Stats tab (Phase 6b), as the signed-in user: the stats
// functions of migrations 0011 §4, 0013 §10 and 0016 check reports:view in the room
// themselves. Every call names the active room (p_org). Each answers at most
// one row per day, week, month or hour of a bounded range (by dispatcher or
// sales rep at most per person), already in order, so one read is the whole
// answer. A failed read throws (the page's error boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[stats] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

/** The rows of one stats call, or a thrown error naming it. */
function rowsOf<T>(fn: string, res: { data: unknown; error: DbError | null }): T[] {
  if (res.error) fail(fn, res.error);
  return (res.data ?? []) as T[];
}

/** Loads entered (created) on each day of `r`, by dispatcher. */
export async function getStatsEntered(organizationId: string, r: DateRange): Promise<StatsEnteredRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_entered", await supabase.rpc("stats_entered", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Loads delivered or picked up on each day of `r`, with each kind of charge. */
export async function getStatsMoved(organizationId: string, r: DateRange, by: StatsMovedBy): Promise<StatsMovedRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_moved", await supabase.rpc("stats_moved", { p_org: organizationId, p_from: r.from, p_to: r.to, p_by: by }));
}

/** Delivered loads of `r` by week (from Sunday) and load type. */
export async function getStatsWeekly(organizationId: string, r: DateRange): Promise<StatsWeeklyRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_weekly", await supabase.rpc("stats_weekly", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Delivered loads of `r` by week and sales rep. */
export async function getStatsSales(organizationId: string, r: DateRange): Promise<StatsSalesRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_sales", await supabase.rpc("stats_sales", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Completed repair cost of `r` by week and unit type. */
export async function getStatsMaintenance(organizationId: string, r: DateRange): Promise<StatsMaintenanceRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_maintenance", await supabase.rpc("stats_maintenance", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Units alive at the end of each month of `r`, by type and ownership; a room's own ownership name as option_label (0032). */
export async function getStatsOwnership(organizationId: string, r: DateRange): Promise<StatsOwnershipRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_fleet_ownership", await supabase.rpc("stats_fleet_ownership", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Active trucks busy and free in each hour of `day` that has begun. */
export async function getStatsTrucksByHour(organizationId: string, day: string): Promise<StatsTrucksHourRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_trucks_by_hour", await supabase.rpc("stats_trucks_by_hour", { p_org: organizationId, p_day: day }));
}

/** Live truck expenses of `r` by week (from Sunday) and kind (migration 0016). */
export async function getStatsExpenses(organizationId: string, r: DateRange): Promise<StatsExpenseRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_expenses", await supabase.rpc("stats_expenses", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Each week's fuel of `r` bought by the trucks that delivered a load that week (migration 0028). */
export async function getStatsDeliveringFuel(organizationId: string, r: DateRange): Promise<StatsDeliveringFuelRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_delivering_fuel", await supabase.rpc("stats_delivering_fuel", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}

/** Live truck expenses of `r` by month and kind (migration 0016). */
export async function getStatsExpensesMonthly(organizationId: string, r: DateRange): Promise<StatsExpenseMonthRow[]> {
  const supabase = await createClient();
  return rowsOf("stats_expenses_monthly", await supabase.rpc("stats_expenses_monthly", { p_org: organizationId, p_from: r.from, p_to: r.to }));
}
