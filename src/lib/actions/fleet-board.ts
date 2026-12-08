"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom } from "@/lib/auth/room";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

/**
 * The eye of the board's edit mode: hides a truck from the working tabs, shows it, or (null) goes back to
 * following its status. A hand choice is a row of fleet_board_layout; "follow the status" keeps the row with
 * hidden null, because the table grants no delete.
 */
export async function setBoardHidden(roomId: string, truckId: string, hidden: boolean | null): Promise<void> {
  const s = await assertModule("trucks", "edit");
  assertRoom(s, roomId);
  if (!isUuid(truckId) || (hidden !== null && typeof hidden !== "boolean")) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.from("trucks").select("id").eq("id", truckId).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[fleet-board] truck read failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }
  if (!data) throw new ActionError("not_found");
  // Not upsert: the column grants allow updating only hidden and position, and an upsert would set every posted column.
  const write = () => supabase.from("fleet_board_layout").update({ hidden }).eq("organization_id", organizationId).eq("truck_id", truckId).select("id");
  const first = await write();
  if (first.error) {
    console.error("[fleet-board] hide failed:", first.error.code, first.error.message);
    throw new ActionError("save_failed");
  }
  if ((first.data ?? []).length !== 1) {
    const ins = await supabase.from("fleet_board_layout").insert({ organization_id: organizationId, truck_id: truckId, hidden });
    if (ins.error) {
      // 23505: another request inserted the row first; update it once more.
      if (ins.error.code !== "23505") {
        console.error("[fleet-board] hide insert failed:", ins.error.code, ins.error.message);
        throw new ActionError("save_failed");
      }
      const again = await write();
      if (again.error || (again.data ?? []).length !== 1) {
        console.error("[fleet-board] hide retry failed:", again.error?.code, again.error?.message);
        throw new ActionError("save_failed");
      }
    }
  }
  await recordAuditEvent({ organizationId, entityType: "truck", entityId: truckId, action: "board_visibility", payload: { hidden } });
  revalidatePath("/fleet");
}

/** Drops a truck before or after another on the board; the database takes the room's board lock and renumbers. */
export async function placeBoardUnit(roomId: string, truckId: string, targetId: string, after: boolean): Promise<void> {
  const s = await assertModule("trucks", "edit");
  assertRoom(s, roomId);
  if (!isUuid(truckId) || !isUuid(targetId) || typeof after !== "boolean" || truckId === targetId) throw new ActionError("invalid_input");
  const supabase = await createClient();
  // The rpc does not know the active room: both trucks must belong to it.
  const owned = await supabase.from("trucks").select("id").in("id", [truckId, targetId]).eq("organization_id", s.organization.id);
  if (owned.error) {
    console.error("[fleet-board] truck read failed:", owned.error.code, owned.error.message);
    throw new ActionError("save_failed");
  }
  if ((owned.data ?? []).length < 2) throw new ActionError("not_found");
  const { error } = await supabase.rpc("place_fleet_board_unit", { p_truck: truckId, p_target: targetId, p_after: after });
  if (error) {
    if (error.code === "P0002") throw new ActionError("not_found");
    if (error.code === "22023") throw new ActionError("invalid_input");
    if (error.code === "42501") throw new ActionError("forbidden");
    console.error("[fleet-board] place failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }
  await recordAuditEvent({ organizationId: s.organization.id, entityType: "truck", entityId: truckId, action: "board_order", payload: { target: targetId, after } });
  revalidatePath("/fleet");
}
