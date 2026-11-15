"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { todayIn } from "@/lib/format/datetime";
import { formValues, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { archiveError, insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { parseTrailerForm } from "@/lib/trailers/form";
import { restoreVinRefusal, withVinTaken } from "@/lib/trucks/form";
import { TRAILERS_TABLE } from "@/lib/trailers/model";
import { TRAILER_LIST } from "@/lib/trailers/list";

const PATH = "/trailers";

/** Create (no `id`) or edit (`id` and the row's raw `updated_at`) a trailer; on success, back to the list with the trailer open. */
export async function saveTrailer(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trailers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseTrailerForm(form, todayIn(s.timezone));
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const id = form.get("id");
  let result;
  if (id === null || id === "") {
    result = await insertRecord(ctx, TRAILERS_TABLE, parsed.value);
  } else {
    const updatedAt = form.get("updated_at");
    if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return { error: "invalid_input", values };
    result = await updateRecord(ctx, TRAILERS_TABLE, id, updatedAt, parsed.value);
  }
  if (!result.ok) {
    // Saved but not recorded in the history: the list must show the saved row behind the dialog.
    if (result.state.saved) revalidatePath(PATH);
    return { ...withVinTaken(result.state, "vin_taken_trailer"), values };
  }

  revalidatePath(PATH);
  // The list opens on a tab that holds the saved record (m8: a new driver is Pre-hire, the list opened on Active).
  redirect(savedRecordHref(form.get("returnTo"), PATH, result.id, { spec: TRAILER_LIST, row: parsed.value, created: id === null || id === "" }));
}

/** Archive (`archived` true) or restore a trailer. Restoring is refused while another live trailer has its unit number or its VIN. */
export async function setTrailerArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("trailers", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const r = await setArchived(ctx, TRAILERS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidatePath(PATH);
    const vin = restoreVinRefusal(r.state, archived, "restore_duplicate_vin_trailer");
    throw vin ? new ActionError(vin) : archiveError(r.state, archived);
  }
  revalidatePath(PATH);
}
