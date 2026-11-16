import "server-only";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { PlannerDriverRow, PlannerLoadRow } from "@/types/database";
import { WEEK_DAYS } from "./week";

// Reads of the Planner board (Phase 9), as the signed-in user: the two lean
// planner views of migration 0014 (planner_driver_list needs dispatch:view;
// planner_load_list dispatch:view and loads:view). Never load_list: its
// card-only columns are computed per row. Every read names the active room;
// each is paged with a total order (readAll). The loads are bounded by the
// week: the spans that overlap it, and the few loads without any date (no
// stops; only the service key writes such a load). A failed read throws (the
// page's error boundary shows it).

const DRIVER_COLUMNS = "driver_id, organization_id, driver_number, driver_name, driver_status, truck_id, truck_unit, driver_cdl_expires_on, driver_medical_card_expires_on";
const LOAD_COLUMNS =
  "id, organization_id, load_number, customer_ref, status, driver_id, customer_name, first_pickup_city, first_pickup_state, first_pickup_at, first_pickup_end, first_pickup_tz, last_delivery_city, last_delivery_state, last_delivery_at, last_delivery_end, trip_start, trip_end";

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
export async function getPlannerData(organizationId: string, boundaries: readonly number[]): Promise<{ drivers: PlannerDriverRow[]; loads: PlannerLoadRow[] }> {
  const db = await createClient();
  const gte = new Date(boundaries[0]).toISOString();
  const lt = new Date(boundaries[WEEK_DAYS]).toISOString();
  const [drivers, dated, undated] = await Promise.all([
    rethrow(
      "drivers read",
      readAll<PlannerDriverRow>((from, to) =>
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
