import "server-only";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { ReportBreakdownRow, ReportBy, ReportDispatcherMoneyRow, ReportSummaryRow, ReportTrendRow, ReportTruckCostRow } from "@/types/database";
import type { Bucket, DateRange } from "./period";

// Reads of the Reports screen (Phase 6), as the signed-in user: the report
// functions of migration 0011 check reports:view in the room themselves. Every
// call names the active room (p_org); the breakdown, which grows with the
// room's customers, drivers and trucks, is read page by page in key order. A
// failed read throws (the page's error boundary shows it).

type DbError = { code?: string; message: string };

function fail(what: string, error: DbError): never {
  console.error(`[reports] ${what} failed:`, error.code, error.message);
  throw new Error(`${what} failed`);
}

/** The headline numbers of `period` in room `organizationId`. */
export async function getReportSummary(organizationId: string, period: DateRange): Promise<ReportSummaryRow> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_summary", { p_org: organizationId, p_from: period.from, p_to: period.to });
  if (error) fail("report summary", error);
  const row = (data as ReportSummaryRow[] | null)?.[0];
  if (!row) fail("report summary", { message: "no row" });
  return row;
}

/** Every row of the breakdown `by` of `period` in room `organizationId`. */
export async function getReportBreakdown(organizationId: string, period: DateRange, by: ReportBy): Promise<ReportBreakdownRow[]> {
  const supabase = await createClient();
  return readAll<ReportBreakdownRow>((from, to) =>
    supabase
      .rpc("report_breakdown", { p_org: organizationId, p_from: period.from, p_to: period.to, p_by: by })
      .order("key", { ascending: true, nullsFirst: true })
      .range(from, to),
  ).catch((e: unknown) => fail("report breakdown", { message: e instanceof Error ? e.message : String(e) }));
}

/** The buckets of `period` that have loads, by day or week, in room `organizationId`. */
export async function getReportTrend(organizationId: string, period: DateRange, bucket: Bucket): Promise<ReportTrendRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("report_trend", { p_org: organizationId, p_from: period.from, p_to: period.to, p_bucket: bucket });
  if (error) fail("report trend", error);
  return (data ?? []) as ReportTrendRow[];
}

/** Each truck's fuel, tolls and completed repairs of `period` in room `organizationId` (migration 0016), read page by page in truck order. */
export async function getReportTruckCosts(organizationId: string, period: DateRange): Promise<ReportTruckCostRow[]> {
  const supabase = await createClient();
  return readAll<ReportTruckCostRow>((from, to) =>
    supabase.rpc("report_truck_costs", { p_org: organizationId, p_from: period.from, p_to: period.to }).order("truck_id", { ascending: true }).range(from, to),
  ).catch((e: unknown) => fail("report truck costs", { message: e instanceof Error ? e.message : String(e) }));
}

/** Each dispatcher's commission and estimated profit of `period` (0047). Ask only with canSeeProfit: the database refuses everyone else. */
export async function getReportDispatcherMoney(organizationId: string, period: DateRange): Promise<ReportDispatcherMoneyRow[]> {
  const supabase = await createClient();
  return readAll<ReportDispatcherMoneyRow>((from, to) =>
    supabase.rpc("report_dispatcher_money", { p_org: organizationId, p_from: period.from, p_to: period.to }).order("member_id", { ascending: true, nullsFirst: true }).range(from, to),
  ).catch((e: unknown) => fail("report dispatcher money", { message: e instanceof Error ? e.message : String(e) }));
}
