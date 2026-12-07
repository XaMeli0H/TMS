import "server-only";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { DispatcherSummaryRow } from "@/lib/dispatchers/types";
import type { PlannerDriverDetails, PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import type { PlannerHomeRow } from "./board";
import type { DriverBoardState } from "./driver-status";
import { WEEK_DAYS } from "./week";

// Reads of the Planner board (Phase 9), as the signed-in user: the two lean
// planner views of migration 0014 (planner_driver_list needs dispatch:view;
// planner_load_list dispatch:view and loads:view). Never load_list: its
// card-only columns are computed per row. Every read names the active room;
// each is paged with a total order (readAll). The loads are bounded by the
// week: the spans that overlap it, and the few loads without any date (no
// stops; only the service key writes such a load). A failed read throws (the
// page's error boundary shows it).

// Dispatchers Task 7: the row details 0042 appended (PlannerDriverDetails).
const DRIVER_COLUMNS =
  "driver_id, organization_id, driver_number, driver_name, driver_status, truck_id, truck_unit, driver_cdl_expires_on, driver_medical_card_expires_on, dispatcher_member_id, dispatcher_name, co_seat_driver_name, trailer_id, trailer_unit, equipment_type, next_available_city, next_available_state, next_available_at";
const LOAD_COLUMNS =
  "id, organization_id, load_number, customer_ref, status, driver_id, customer_name, first_pickup_city, first_pickup_state, first_pickup_at, first_pickup_end, first_pickup_tz, last_delivery_city, last_delivery_state, last_delivery_at, last_delivery_end, trip_start, trip_end, co_driver_id, co_driver_name, first_pickup_fcfs, last_delivery_fcfs";

/** A driver row of the board with its 0042 details. */
export type PlannerBoardDriver = PlannerDriverRow & PlannerDriverDetails;

async function rethrow<T>(what: string, p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    console.error(`[planner] ${what} failed:`, e instanceof Error ? e.message : e);
    throw new Error(`${what} failed`);
  }
}

/**
 * The board's rows for room `organizationId` and the week whose eight
 * midnights are `boundaries` (plannerWeek): the room's drivers, and its loads
 * whose trip span overlaps the week or that have none.
 */
export async function getPlannerData(organizationId: string, boundaries: readonly number[]): Promise<{ drivers: PlannerBoardDriver[]; loads: PlannerLoadRow[] }> {
  const db = await createClient();
  const gte = new Date(boundaries[0]).toISOString();
  const lt = new Date(boundaries[WEEK_DAYS]).toISOString();
  const [drivers, dated, undated] = await Promise.all([
    rethrow(
      "drivers read",
      readAll<PlannerBoardDriver>((from, to) =>
        db.from("planner_driver_list").select(DRIVER_COLUMNS).eq("organization_id", organizationId).order("driver_name").order("driver_id").range(from, to),
      ),
    ),
    rethrow(
      "week loads read",
      readAll<PlannerLoadRow>((from, to) =>
        db.from("planner_load_list").select(LOAD_COLUMNS).eq("organization_id", organizationId).lt("trip_start", lt).gte("trip_end", gte).order("id").range(from, to),
      ),
    ),
    rethrow(
      "undated loads read",
      readAll<PlannerLoadRow>((from, to) => db.from("planner_load_list").select(LOAD_COLUMNS).eq("organization_id", organizationId).is("trip_start", null).order("id").range(from, to)),
    ),
  ]);
  return { drivers, loads: [...dated, ...undated] };
}

/**
 * The dispatchers' strip of room `organizationId` (dispatcher_summary, 0042): one row per active
 * member with the loads right, and a null member for "No dispatcher". A failed read throws.
 */
export async function getDispatcherSummary(organizationId: string): Promise<DispatcherSummaryRow[]> {
  const db = await createClient();
  const { data, error } = await db.rpc("dispatcher_summary", { p_org: organizationId });
  if (error) {
    console.error("[planner] dispatcher summary failed:", error.code, error.message);
    throw new Error("dispatcher summary failed");
  }
  return (data ?? []) as DispatcherSummaryRow[];
}

const STATE_COLUMNS =
  "driver_id, truck_id, truck_status, truck_in_repair, current_load_id, current_load_status, last_delivered_at, home_starts_on, home_ends_on, location_label, located_at";

/**
 * Colleague point 6: each driver's state today (driver_board_state, 0051) and
 * the live home periods that touch the week `firstDay`..`lastDay` ("YYYY-MM-DD").
 * Both name the active room and are paged with a total order. A failed read throws.
 */
export async function getPlannerHomeData(organizationId: string, firstDay: string, lastDay: string): Promise<{ states: DriverBoardState[]; homes: PlannerHomeRow[] }> {
  const db = await createClient();
  const [states, homes] = await Promise.all([
    rethrow(
      "driver states read",
      readAll<DriverBoardState>((from, to) => db.from("driver_board_state").select(STATE_COLUMNS).eq("organization_id", organizationId).order("driver_id").range(from, to)),
    ),
    getHomePeriods(organizationId, firstDay, lastDay),
  ]);
  return { states, homes };
}

/** The room's live home periods that touch firstDay..lastDay (both ends included), by start day. */
export async function getHomePeriods(organizationId: string, firstDay: string, lastDay: string): Promise<PlannerHomeRow[]> {
  const db = await createClient();
  return rethrow(
    "home time read",
    readAll<PlannerHomeRow>((from, to) =>
      db
        .from("driver_home_time")
        .select("id, driver_id, starts_on, ends_on, note")
        .eq("organization_id", organizationId)
        .is("archived_at", null)
        .lte("starts_on", lastDay)
        .gte("ends_on", firstDay)
        .order("starts_on")
        .order("id")
        .range(from, to),
    ),
  );
}
