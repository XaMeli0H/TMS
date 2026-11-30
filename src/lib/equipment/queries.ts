import "server-only";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import type { AssetType, EquipmentAssignment } from "@/types/database";

// Reads of equipment assignments for the panels and the assign dialog, as the
// signed-in user (RLS), each bound to the active room. A failed read throws a
// plain Error: these run in server components (the page's error boundary), and
// the equipment actions wrap them (see src/lib/actions/equipment.ts).

/**
 * An assignment with its labels: the driver's name (whoever may see the row
 * sees who holds the unit) and the unit number, null when the caller cannot
 * view that unit's module (the same rule as driver_list).
 */
export type AssignmentView = EquipmentAssignment & { driver_name: string; unit_number: string | null };

const COLUMNS = "id, organization_id, driver_id, asset_type, truck_id, trailer_id, seat, started_at, ended_at, created_by, note, created_at, updated_at";
const LABEL_CHUNK = 200;

export type AssignmentsBy = { driverId: string } | { truckId: string } | { trailerId: string };

/** Newest first (started_at desc, id desc), at most `limit` rows of one driver, truck or trailer of room `organizationId`. */
export async function listAssignments(organizationId: string, by: AssignmentsBy, limit = 20): Promise<AssignmentView[]> {
  const supabase = await createClient();
  const [column, id] = "driverId" in by ? ["driver_id", by.driverId] : "truckId" in by ? ["truck_id", by.truckId] : ["trailer_id", by.trailerId];
  const { data, error } = await supabase
    .from("equipment_assignments")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq(column, id)
    .order("started_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(Math.max(1, Math.min(limit, 100)));
  if (error) {
    console.error("[equipment] list assignments failed:", error.code, error.message);
    throw new Error("assignments load failed");
  }
  const rows = (data ?? []) as unknown as EquipmentAssignment[];
  const labels = await assignmentLabels(organizationId, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, driver_name: labels.get(r.id)?.driver_name ?? "Driver", unit_number: labels.get(r.id)?.unit_number ?? null }));
}

/** equipment_assignment_labels() of migration 0005, in chunks. */
async function assignmentLabels(organizationId: string, ids: string[]): Promise<Map<string, { driver_name: string; unit_number: string | null }>> {
  const out = new Map<string, { driver_name: string; unit_number: string | null }>();
  if (ids.length === 0) return out;
  const supabase = await createClient();
  for (let i = 0; i < ids.length; i += LABEL_CHUNK) {
    const { data, error } = await supabase.rpc("equipment_assignment_labels", { p_organization_id: organizationId, p_assignment_ids: ids.slice(i, i + LABEL_CHUNK) });
    if (error) {
      console.error("[equipment] labels failed:", error.code, error.message);
      throw new Error("assignment labels failed");
    }
    for (const l of (data ?? []) as { assignment_id: string; driver_name: string; unit_number: string | null }[]) {
      out.set(l.assignment_id, { driver_name: l.driver_name, unit_number: l.unit_number });
    }
  }
  return out;
}

export interface AssignableAsset {
  id: string;
  unit_number: string;
  holder: { driverId: string; name: string } | null;
  /** The co-driver seat of a team truck (0042); null when open, always null for a trailer. */
  coHolder: { driverId: string; name: string } | null;
  status: string;
}

/** Live (non-archived) trucks or trailers of room `organizationId` by unit number, each with its current driver and its status. */
export async function listAssignableAssets(organizationId: string, type: AssetType): Promise<AssignableAsset[]> {
  const supabase = await createClient();
  const units =
    type === "truck"
      ? await readAll<{ id: string; unit_number: string; status: string }>((from, to) =>
          supabase.from("trucks").select("id, unit_number, status").eq("organization_id", organizationId).is("archived_at", null).order("unit_number").order("id").range(from, to),
        )
      : await readAll<{ id: string; unit_number: string; status: string }>((from, to) =>
          supabase.from("trailers").select("id, unit_number, status").eq("organization_id", organizationId).is("archived_at", null).order("unit_number").order("id").range(from, to),
        );
  const open = await readAll<{ id: string; driver_id: string; truck_id: string | null; trailer_id: string | null; seat: string }>((from, to) =>
    supabase
      .from("equipment_assignments")
      .select("id, driver_id, truck_id, trailer_id, seat")
      .eq("organization_id", organizationId)
      .eq("asset_type", type)
      .is("ended_at", null)
      .order("id")
      .range(from, to),
  );
  const labels = await assignmentLabels(organizationId, open.map((o) => o.id));
  // One map per seat (0042): a team truck has a primary holder and a co-driver.
  const holdersOf = (seat: string) =>
    new Map(open.filter((o) => o.seat === seat).map((o) => [(type === "truck" ? o.truck_id : o.trailer_id) as string, { driverId: o.driver_id, name: labels.get(o.id)?.driver_name ?? "Driver" }]));
  const primary = holdersOf("primary");
  const co = holdersOf("co");
  return units.map((u) => ({ id: u.id, unit_number: u.unit_number, holder: primary.get(u.id) ?? null, coHolder: co.get(u.id) ?? null, status: u.status }));
}
