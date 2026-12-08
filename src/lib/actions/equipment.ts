"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { assignedHref, assignmentErrorCode, parseAssignForm } from "@/lib/equipment/assignments";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { AssetType, Seat } from "@/types/database";

// Assign and release equipment. The rules live in the database
// (assign_equipment / release_equipment, migration 0005); these actions guard,
// call the function with the session's room, map its stable codes and audit.
// No read here throws a plain Error: a failed read ends as the form state
// "save_failed" (assign) or ActionError("save_failed") (release).

const ENTITY = "driver";
const revalidate = () => {
  revalidatePath("/drivers");
  revalidatePath("/trucks");
  revalidatePath("/trailers");
};

class ReadFailed extends Error {}

/** One read bound to the room; a database error becomes ReadFailed (logged without row data). */
async function readOne<T>(what: string, q: PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>): Promise<T | null> {
  const { data, error } = await q;
  if (error) {
    console.error(`[equipment] ${what} failed:`, error.code, error.message);
    throw new ReadFailed(what);
  }
  return (data as T | null) ?? null;
}

/** The unit's number as the caller sees it (null when not visible), for the audit payload. */
async function unitNumber(supabase: SupabaseClient, organizationId: string, type: AssetType, id: string): Promise<string | null> {
  const row =
    type === "truck"
      ? await readOne<{ unit_number: string }>("unit read", supabase.from("trucks").select("unit_number").eq("organization_id", organizationId).eq("id", id).maybeSingle())
      : await readOne<{ unit_number: string }>("unit read", supabase.from("trailers").select("unit_number").eq("organization_id", organizationId).eq("id", id).maybeSingle());
  return row?.unit_number ?? null;
}

/**
 * Give a truck to a driver (a trailer is refused: it hooks to a truck, see trailer-hooks.ts) of the active room (form fields
 * driver_id, asset_type, asset_id, take_over, note, returnTo). On success,
 * back to the driver's panel with the dialog closed.
 */
export async function assignEquipment(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("drivers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseAssignForm(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const { driver_id: driverId, asset_type: type, asset_id: assetId, take_over: takeOver, note, seat: postedSeat } = parsed.value as {
    driver_id: string;
    asset_type: AssetType;
    asset_id: string;
    take_over: boolean;
    note: string | null;
    seat: Seat | null;
  };
  // Trailers hook to trucks now (trailer_hooks), not to drivers.
  if (type === "trailer") return { error: "trailer_hooks_to_truck", values };
  const seat: Seat = postedSeat === "co" ? "co" : "primary";
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const column = type === "truck" ? "truck_id" : "trailer_id";

  // Before the call, for the audit: the driver's own open row of this type (an unchanged
  // re-assign is not audited) and the unit's holder (took_over_from).
  let own: { id: string } | null;
  let holder: { driver_id: string } | null;
  try {
    own = await readOne<{ id: string }>(
      "own row read",
      supabase.from("equipment_assignments").select("id").eq("organization_id", organizationId).eq("driver_id", driverId).eq("asset_type", type).eq(column, assetId).eq("seat", seat).is("ended_at", null).maybeSingle(),
    );
    holder = await readOne<{ driver_id: string }>(
      "holder read",
      supabase.from("equipment_assignments").select("driver_id").eq("organization_id", organizationId).eq(column, assetId).eq("seat", seat).is("ended_at", null).maybeSingle(),
    );
  } catch (e) {
    if (e instanceof ReadFailed) return { error: "save_failed", values };
    throw e;
  }

  const { data: id, error } = await supabase.rpc("assign_equipment", {
    p_organization_id: organizationId,
    p_driver_id: driverId,
    p_asset_type: type,
    p_asset_id: assetId,
    p_take_over: takeOver,
    p_note: note,
    p_seat: seat,
  });
  if (error) {
    const code = assignmentErrorCode(error);
    // Every mapped code is a refusal about the data (taken, archived, gone meanwhile): the page under
    // the dialog is stale, so it is refreshed and the error comes with the current state.
    if (code) {
      revalidate();
      return { error: code, values };
    }
    if (error.code === "42501") return { error: "forbidden", values };
    console.error("[equipment] assign failed:", error.code, error.message);
    return { error: "save_failed", values };
  }

  if (own?.id !== id) {
    try {
      await recordAuditEvent({
        organizationId,
        entityType: ENTITY,
        entityId: driverId,
        action: "equipment_assigned",
        payload: {
          asset_type: type,
          asset_id: assetId,
          unit_number: await unitNumber(supabase, organizationId, type, assetId),
          took_over_from: holder && holder.driver_id !== driverId ? holder.driver_id : null,
          seat,
        },
      });
    } catch (e) {
      // The assignment is written; say so (audit_failed), and show it behind the dialog.
      revalidate();
      if (e instanceof ReadFailed || e instanceof ActionError) return { error: "audit_failed", values };
      throw e;
    }
  }

  revalidate();
  redirect(assignedHref(form.get("returnTo"), driverId));
}

/** Close an open assignment of the active room now (driver, truck and trailer panels). */
export async function releaseEquipment(roomId: string, assignmentId: string): Promise<void> {
  const s = await assertModule("drivers", "edit");
  assertRoom(s, roomId);
  if (!isUuid(assignmentId)) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();

  let row: { driver_id: string; asset_type: AssetType; truck_id: string | null; trailer_id: string | null } | null;
  try {
    row = await readOne(
      "assignment read",
      supabase.from("equipment_assignments").select("driver_id, asset_type, truck_id, trailer_id").eq("organization_id", organizationId).eq("id", assignmentId).is("ended_at", null).maybeSingle(),
    );
  } catch (e) {
    if (e instanceof ReadFailed) throw new ActionError("save_failed");
    throw e;
  }
  if (!row) throw new ActionError("not_found");

  const { error } = await supabase.rpc("release_equipment", { p_organization_id: organizationId, p_assignment_id: assignmentId });
  if (error) {
    const code = assignmentErrorCode(error);
    if (code) throw new ActionError(code);
    if (error.code === "42501") throw new ActionError("forbidden");
    console.error("[equipment] release failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }

  const assetId = (row.asset_type === "truck" ? row.truck_id : row.trailer_id) as string;
  try {
    await recordAuditEvent({
      organizationId,
      entityType: ENTITY,
      entityId: row.driver_id,
      action: "equipment_released",
      payload: { asset_type: row.asset_type, asset_id: assetId, unit_number: await unitNumber(supabase, organizationId, row.asset_type, assetId), took_over_from: null },
    });
  } catch (e) {
    revalidate();
    if (e instanceof ReadFailed || e instanceof ActionError) throw new ActionError("audit_failed");
    throw e;
  }
  revalidate();
}
