"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { formValues, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { listMemberOptions } from "@/lib/masterdata/member-options";
import { archiveError, insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { checkOffered } from "@/lib/masterdata/references";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { parseTeamForm } from "@/lib/teams/form";
import { TEAM_LIST } from "@/lib/teams/list";
import { TEAMS_TABLE } from "@/lib/teams/model";

const PATH = "/drivers/teams";
/** Team names and archiving show in the drivers grid and its team filter too. */
const revalidate = () => {
  revalidatePath(PATH);
  revalidatePath("/drivers");
};

/** A manager the form did not offer is a field error; an edit may keep the team's current manager (deactivated since). */
async function managerErrors(supabase: SupabaseClient, organizationId: string, value: Record<string, unknown>, id: string | null) {
  if (!value.manager_member_id) return {};
  const offered = { manager_member_id: (await listMemberOptions(organizationId)).map((o) => o.value) };
  const errors = checkOffered(value, offered);
  if (Object.keys(errors).length === 0 || id === null) return errors;
  const { data, error } = await supabase.from("teams").select("manager_member_id").eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[teams] read current manager failed:", error.code, error.message);
    throw new ActionError("save_failed");
  }
  return checkOffered(value, offered, data as { manager_member_id: string | null } | null);
}

/** Create (no `id`) or edit (`id` and the row's raw `updated_at`) a team; on success, back to the teams list with the team open. */
export async function saveTeam(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("drivers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseTeamForm(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };

  const rawId = form.get("id");
  const id = rawId === null || rawId === "" ? null : rawId;
  const updatedAt = form.get("updated_at");
  if (id !== null && (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "")) return { error: "invalid_input", values };

  const supabase = await createClient();
  const ctx = { supabase, organizationId: s.organization.id };
  // The member options and the current manager are reads: a failed one ends as a readable
  // "save_failed" with the posted values, never as a thrown Error (that would reach the error boundary).
  let refErrors: Record<string, string>;
  try {
    refErrors = await managerErrors(supabase, ctx.organizationId, parsed.value, id);
  } catch {
    console.error("[teams] save: reading the member options failed");
    return { error: "save_failed", values };
  }
  if (Object.keys(refErrors).length > 0) return { fieldErrors: refErrors, values };

  const result = id === null ? await insertRecord(ctx, TEAMS_TABLE, parsed.value) : await updateRecord(ctx, TEAMS_TABLE, id, updatedAt as string, parsed.value);
  if (!result.ok) {
    if (result.state.saved) revalidate();
    return { ...result.state, values };
  }

  revalidate();
  // The list's tabs, so a team created from the Archived tab lands where it is listed (stream P, fix round 1).
  redirect(savedRecordHref(form.get("returnTo"), PATH, result.id, { spec: TEAM_LIST, row: parsed.value, created: id === null }));
}

/** Archive (`archived` true) or restore a team. Its drivers keep it; restoring is refused while a live team has the name. */
export async function setTeamArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("drivers", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const r = await setArchived(ctx, TEAMS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidate();
    const e = archiveError(r.state, archived);
    // archiveError's sentence speaks of a number; a team has a name.
    throw e.code === "restore_duplicate" ? new ActionError("restore_duplicate_name") : e;
  }
  revalidate();
}
