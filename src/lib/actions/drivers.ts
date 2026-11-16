"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { listTeamOptions } from "@/lib/drivers/filters";
import { parseDriverForm } from "@/lib/drivers/form";
import { todayIn } from "@/lib/format/datetime";
import { DRIVERS_TABLE } from "@/lib/drivers/model";
import { formValues, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { listMemberOptions } from "@/lib/masterdata/member-options";
import { archiveError, insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { checkOffered } from "@/lib/masterdata/references";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { DRIVER_LIST } from "@/lib/drivers/list";

const PATH = "/drivers";
/** Driver changes move the teams page's counts. */
const revalidate = () => {
  revalidatePath(PATH);
  revalidatePath(`${PATH}/teams`);
};

/**
 * Field errors for a team or fleet manager the form did not offer (another
 * room's id, an archived team, a deactivated member), checked before the write.
 * An edit may keep the driver's current value even if it is no longer offered.
 */
async function referenceErrors(supabase: SupabaseClient, organizationId: string, value: Record<string, unknown>, id: string | null) {
  const offered: Record<string, string[]> = {};
  if (value.team_id) offered.team_id = (await listTeamOptions(organizationId)).map((o) => o.value);
  if (value.fleet_manager_member_id) offered.fleet_manager_member_id = (await listMemberOptions(organizationId)).map((o) => o.value);
  const errors = checkOffered(value, offered);
  if (Object.keys(errors).length === 0 || id === null) return errors;
  const { data, error } = await supabase.from("drivers").select("team_id, fleet_manager_member_id").eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[drivers] read current references failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }
  return checkOffered(value, offered, data as { team_id: string | null; fleet_manager_member_id: string | null } | null);
}

/** Create (no `id`) or edit (`id` and the row's raw `updated_at`) a driver; on success, back to the list with the driver open. */
export async function saveDriver(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("drivers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseDriverForm(form, todayIn(s.timezone));
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };

  const rawId = form.get("id");
  const id = rawId === null || rawId === "" ? null : rawId;
  const updatedAt = form.get("updated_at");
  if (id !== null && (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "")) return { error: "invalid_input", values };

  const supabase = await createClient();
  const ctx = { supabase, organizationId: s.organization.id };
  // The option lists and the current references are reads: a failed one ends as a readable
  // "save_failed" with the posted values, never as a thrown Error (that would reach the error boundary).
  let refErrors: Record<string, string>;
  try {
    refErrors = await referenceErrors(supabase, ctx.organizationId, parsed.value, id);
  } catch {
    console.error("[drivers] save: reading the team or member options failed");
    return { error: "save_failed", values };
  }
  if (Object.keys(refErrors).length > 0) return { fieldErrors: refErrors, values };

  const result = id === null ? await insertRecord(ctx, DRIVERS_TABLE, parsed.value) : await updateRecord(ctx, DRIVERS_TABLE, id, updatedAt as string, parsed.value);
  if (!result.ok) {
    // Saved but not recorded in the history: the list must show the saved row behind the dialog.
    if (result.state.saved) revalidate();
    return { ...result.state, values };
  }

  revalidate();
  // The list opens on a tab that holds the saved record (m8: a new driver is Pre-hire, the list opened on Active).
  redirect(savedRecordHref(form.get("returnTo"), PATH, result.id, { spec: DRIVER_LIST, row: parsed.value, created: id === null }));
}

/** Archive (`archived` true) or restore a driver. Restoring is refused while another live driver has the number. */
export async function setDriverArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("drivers", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const r = await setArchived(ctx, DRIVERS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidate();
    throw archiveError(r.state, archived);
  }
  revalidate();
}
