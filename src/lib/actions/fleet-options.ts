"use server";

import { revalidatePath } from "next/cache";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { FLEET_OPTION_KINDS, FLEET_OPTIONS_TABLE, isFleetOptionKind, OPTION_PREFIX, optionChoice, parseFleetOptionLabel } from "@/lib/fleet/options";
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

/**
 * "Save order" of one list (0045): the form posts `kind`, every `entry` of the list in the room's order
 * and a `hidden` for each built-in name left out of the forms. Positions 10, 20, 30... are written (update by id, insert the missing; never an upsert, see the column grants);
 * nothing is deleted (the table grants no delete), so rows of the kind not posted stay as they are.
 */
export async function saveFleetListLayout(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const kind = form.get("kind");
  if (!isFleetOptionKind(kind)) return { error: "invalid_input" };
  const entries = form.getAll("entry").filter((e): e is string => typeof e === "string");
  const hidden = new Set(form.getAll("hidden").filter((e): e is string => typeof e === "string"));
  if (entries.length === 0 || new Set(entries).size !== entries.length || [...hidden].some((h) => !entries.includes(h) || h.startsWith(OPTION_PREFIX))) {
    return { error: "invalid_input" };
  }
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data: own, error: readError } = await supabase.from("fleet_options").select("id").eq("organization_id", organizationId).eq("kind", kind);
  if (readError) {
    console.error("[fleet-options] read failed:", readError.code, readError.message);
    return { error: "save_failed" };
  }
  const allowed = new Set<string>([
    ...FLEET_OPTION_KINDS.find((k) => k.value === kind)!.presets.map((p) => p.value as string),
    ...(own ?? []).map((o: { id: string }) => optionChoice(o.id)),
  ]);
  if (entries.some((e) => !allowed.has(e))) return { error: "invalid_input" };

  const rows = entries.map((entry, i) => ({ organization_id: organizationId, kind, entry, position: (i + 1) * 10, hidden: hidden.has(entry) }));
  // Not upsert: the column grants allow updating only position and hidden, and an upsert would set every posted column.
  const { data: have, error: haveError } = await supabase.from("fleet_list_entries").select("id, entry").eq("organization_id", organizationId).eq("kind", kind);
  if (haveError) {
    console.error("[fleet-options] layout read failed:", haveError.code, haveError.message);
    return { error: "save_failed" };
  }
  const idOf = new Map((have ?? []).map((r: { id: string; entry: string }) => [r.entry, r.id]));
  const missing = [];
  for (const row of rows) {
    const id = idOf.get(row.entry);
    if (!id) {
      missing.push(row);
      continue;
    }
    const { data: upd, error: updError } = await supabase.from("fleet_list_entries").update({ position: row.position, hidden: row.hidden }).eq("id", id).eq("organization_id", organizationId).select("id");
    if (updError || (upd ?? []).length !== 1) {
      console.error("[fleet-options] layout update failed:", updError?.code, updError?.message);
      return { error: "save_failed" };
    }
  }
  if (missing.length > 0) {
    const { data: added, error } = await supabase.from("fleet_list_entries").insert(missing).select("id");
    if (error || (added ?? []).length !== missing.length) {
      console.error("[fleet-options] layout insert failed:", error?.code, error?.message);
      return { error: "save_failed" };
    }
  }
  await recordAuditEvent({
    organizationId,
    entityType: "fleet_option",
    entityId: organizationId,
    action: "reorder",
    payload: { kind, order: entries, hidden: entries.filter((e) => hidden.has(e)) },
  });
  revalidate();
  return {};
}
