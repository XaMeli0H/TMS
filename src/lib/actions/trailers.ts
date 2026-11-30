"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { todayIn } from "@/lib/format/datetime";
import { formValues, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { archiveError, insertRecord, setArchived, updateRecord, type MutationCtx } from "@/lib/masterdata/mutate";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { parseHomeYardField, parseTrailerForm } from "@/lib/trailers/form";
import { restoreVinRefusal, withVinTaken } from "@/lib/trucks/form";
import { TRAILERS_TABLE } from "@/lib/trailers/model";
import { TRAILER_LIST } from "@/lib/trailers/list";

const PATH = "/trailers";

/**
 * May `yardId` be saved as the trailer's home yard (0041)? A live yard of the room (one
 * room-bound read, under places RLS), or, on an edit, the trailer's stored value posted again
 * (a yard archived, or no longer a yard, since). For a session with Places view: saveTrailer
 * refuses a yard from any other before this. A failed read is logged and thrown as
 * ActionError("save_failed").
 */
async function homeYardAllowed(c: MutationCtx, yardId: string, trailerId: string | null): Promise<boolean> {
  const live = await c.supabase.from("places").select("id").eq("organization_id", c.organizationId).eq("id", yardId).eq("zone_kind", "yard").is("archived_at", null).maybeSingle();
  if (live.error) {
    console.error("[trailers] home yard read failed:", live.error.code, live.error.message);
    throw new ActionError("save_failed");
  }
  if (live.data) return true;
  if (trailerId === null) return false;
  const stored = await c.supabase.from("trailers").select("home_place_id").eq("organization_id", c.organizationId).eq("id", trailerId).maybeSingle();
  if (stored.error) {
    console.error("[trailers] stored home yard read failed:", stored.error.code, stored.error.message);
    throw new ActionError("save_failed");
  }
  return (stored.data as { home_place_id: string | null } | null)?.home_place_id === yardId;
}

/**
 * The trailer the form saves: null for a new one; the one its `id` names, with the raw
 * `updated_at` the form was opened with; "invalid" when the form names it badly.
 */
function editedTrailer(form: FormData): { id: string; updatedAt: string } | null | "invalid" {
  const id = form.get("id");
  if (id === null || id === "") return null;
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return "invalid";
  return { id, updatedAt };
}

/**
 * Create (no `id`) or edit (`id` and the row's raw `updated_at`) a trailer; on success, back to the list with the trailer open.
 * The home yard (0041) is written only when the form had the field, which it has only for sessions with Places view:
 * a save without it leaves the stored value alone.
 */
export async function saveTrailer(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trailers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseTrailerForm(form, todayIn(s.timezone));
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const yard = parseHomeYardField(form);
  // Yards are places: without Places view in the room nobody chooses one, a platform admin in a room
  // with Places switched off included (RLS would let him read them; the room's own members cannot).
  // The form has no Home yard field for such a session, so any posted value is a crafted one, None
  // included (it would clear the yard): refused before any read.
  if (yard.posted && !hasModuleAccess(s, "places")) return { fieldErrors: { home_place_id: "home_yard_invalid" }, values };
  if ("error" in yard) return { fieldErrors: { home_place_id: yard.error }, values };

  const edit = editedTrailer(form);
  if (edit === "invalid") return { error: "invalid_input", values };
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  if (yard.posted) {
    if (yard.value !== null) {
      let allowed: boolean;
      try {
        allowed = await homeYardAllowed(ctx, yard.value, edit?.id ?? null);
      } catch (e) {
        // A failed read is a readable refusal with what was typed, not the error page.
        if (e instanceof ActionError) return { error: e.code, values };
        throw e;
      }
      if (!allowed) return { fieldErrors: { home_place_id: "home_yard_invalid" }, values };
    }
    parsed.value.home_place_id = yard.value;
  }

  const result = edit === null ? await insertRecord(ctx, TRAILERS_TABLE, parsed.value) : await updateRecord(ctx, TRAILERS_TABLE, edit.id, edit.updatedAt, parsed.value);
  if (!result.ok) {
    // Saved but not recorded in the history: the list must show the saved row behind the dialog.
    if (result.state.saved) revalidatePath(PATH);
    return { ...withVinTaken(result.state, "vin_taken_trailer"), values };
  }

  revalidatePath(PATH);
  // The list opens on a tab that holds the saved record (m8: a new driver is Pre-hire, the list opened on Active).
  redirect(savedRecordHref(form.get("returnTo"), PATH, result.id, { spec: TRAILER_LIST, row: parsed.value, created: edit === null }));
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
