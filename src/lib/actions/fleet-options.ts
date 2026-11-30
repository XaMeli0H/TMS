"use server";

import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { FLEET_OPTIONS_TABLE, isFleetOptionKind, parseFleetOptionLabel } from "@/lib/fleet/options";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Settings › Fleet lists (migration 0032): the room's own trailer types and
// ownership names. Room admins with admin: edit add, rename, archive and
// restore them; every write goes through src/lib/masterdata/mutate.ts, which
// writes as the user (RLS) and records the audit row (entity fleet_option:
// create, update, archive, restore).

/** Pages that show the names: the settings list and the units' pickers, lists and cards. */
function revalidate() {
  revalidatePath("/settings/fleet");
  revalidatePath("/trucks");
  revalidatePath("/trailers");
}

/** A duplicate live name of the list is told under the name field. */
function taken(state: FormState): FormState {
  return state.fieldErrors?.label === "duplicate" ? { ...state, fieldErrors: { ...state.fieldErrors, label: "fleet_option_taken" } } : state;
}

/** Add (no `id`) or rename (`id` and the row's raw `updated_at`) one name of the list `kind`. */
export async function saveFleetOption(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const kind = form.get("kind");
  if (!isFleetOptionKind(kind)) return { error: "invalid_input", values };
  const label = parseFleetOptionLabel(typeof values.label === "string" ? values.label : "", kind);
  if ("error" in label) return { fieldErrors: { label: label.error }, values };

  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const id = form.get("id");
  let result;
  if (id === null || id === "") {
    result = await insertRecord(ctx, FLEET_OPTIONS_TABLE, { kind, label: label.value });
  } else {
    const updatedAt = form.get("updated_at");
    if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return { error: "invalid_input", values };
    result = await updateRecord(ctx, FLEET_OPTIONS_TABLE, id, updatedAt, { label: label.value });
  }
  if (!result.ok) {
    if (result.state.saved) revalidate();
    return { ...taken(result.state), values };
  }
  revalidate();
  return {};
}

/**
 * Archive (`archived` "1") or restore (`archived` "0") one name. An archived
 * name leaves the pickers; the units that have it keep it. Restoring is
 * refused while a live name of the list is the same.
 */
export async function setFleetOptionArchived(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const id = form.get("id");
  const flag = form.get("archived");
  if (!isUuid(id) || (flag !== "1" && flag !== "0")) return { error: "invalid_input" };
  const archived = flag === "1";
  const ctx = { supabase: await createClient(), organizationId: s.organization.id };
  const r = await setArchived(ctx, FLEET_OPTIONS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidate();
    if (!archived && !r.state.error && r.state.fieldErrors?.label === "duplicate") return { error: "fleet_option_restore_duplicate" };
    return { error: r.state.error ?? Object.values(r.state.fieldErrors ?? {})[0] ?? "save_failed" };
  }
  revalidate();
  return {};
}
