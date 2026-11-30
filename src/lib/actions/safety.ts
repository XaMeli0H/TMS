"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { recordAuditEvent } from "@/lib/audit/log";
import { todayIn } from "@/lib/format/datetime";
import { formValues, savedRecordHref, type FormState } from "@/lib/masterdata/form";
import { archiveError, insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import { checkOffered } from "@/lib/masterdata/references";
import { parseAccidentForm, parseClosingNote, parseComplianceForm, parseOwnerValue } from "@/lib/safety/form";
import { ACCIDENT_LIST } from "@/lib/safety/list";
import { ACCIDENTS_TABLE, COMPLIANCE_ITEMS_TABLE, isOpenAccidentStatus, itemKindsFor } from "@/lib/safety/model";
import { findLoadByNumber, getAccident, getComplianceItem, listCrewOptions } from "@/lib/safety/queries";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { ComplianceItem, ComplianceOwnerType } from "@/types/database";

// Safety (Phase 7): compliance items and accidents. Writes go through the
// master-data helpers (insertRecord, updateRecord, setArchived: RLS applies,
// each followed by its audit row) or, for closing and reopening an accident,
// a guarded update audited here. No read here throws a plain Error to the
// client: a failed read ends as "save_failed".

const SAFETY = "/safety";
const ACCIDENTS = "/safety/accidents";
/** Where a paper's dialog may return to: the Safety page or an owner's card. */
const RETURN_PATHS = [SAFETY, "/drivers", "/trucks", "/trailers"];
const ENTITY_ACCIDENT = "accident";

/** A paper's change shows on the Safety page, the owner's card and the load card's warnings. */
const revalidatePapers = () => {
  revalidatePath(SAFETY);
  revalidatePath("/drivers");
  revalidatePath("/trucks");
  revalidatePath("/trailers");
  revalidatePath("/loads");
};
const revalidateAccidents = () => revalidatePath(ACCIDENTS);

/** The posted `returnTo` when it is a path under one of RETURN_PATHS, else the Safety page. */
function paperReturn(raw: unknown): string {
  const path = safeNextPath(raw, SAFETY);
  const bare = path.split(/[?#]/)[0];
  return RETURN_PATHS.some((p) => bare === p || bare.startsWith(`${p}/`)) ? path : SAFETY;
}

const OWNER_COLUMN: Record<ComplianceOwnerType, "driver_id" | "truck_id" | "trailer_id"> = { driver: "driver_id", truck: "truck_id", trailer: "trailer_id" };

class ReadFailed extends Error {}

/** A read that may fail: the failure becomes ReadFailed (logged), so the action answers "save_failed". */
async function guardedRead<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    console.error(`[safety] ${what} failed:`, e instanceof Error ? e.message : e);
    throw new ReadFailed(what);
  }
}

/**
 * Create (no `id`) or edit (`id` and the item's raw `updated_at`) a
 * compliance item: `owner` (a live driver, truck or trailer of the room that
 * the user can see; fixed once created), `kind`, `title` (an `other` paper's
 * name), `expires_on`, `note`. One live item per owner and kind (`other`
 * excepted): a second one is refused next to the kind. On success, back to
 * `returnTo` (the Safety page or the owner's card) with the dialog closed.
 */
export async function saveComplianceItem(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseComplianceForm(form, todayIn(s.timezone));
  // Every field error in one pass (ACC-5): the owner and kind checks below run
  // on what the form read even when another field (the date, say) is refused.
  const fieldErrors: Record<string, string> = parsed.ok ? {} : { ...parsed.fieldErrors };
  const postedOwner = parsed.ok ? { type: parsed.value.owner_type, id: parsed.value.owner_id } : fieldErrors.owner ? null : parseOwnerValue(String(form.get("owner") ?? "").trim());
  const postedKind = parsed.ok ? parsed.value.kind : fieldErrors.kind ? null : String(form.get("kind") ?? "").trim();

  const rawId = form.get("id");
  const id = rawId === null || rawId === "" ? null : rawId;
  const updatedAt = form.get("updated_at");
  if (id !== null && (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "")) return { error: "invalid_input", values };

  const organizationId = s.organization.id;
  const supabase = await createClient();
  const ctx = { supabase, organizationId };
  let current: ComplianceItem | null = null;
  try {
    if (id !== null) {
      current = await guardedRead("item read", () => getComplianceItem(organizationId, id));
      if (!current || current.archived_at !== null) return { error: "not_found", values };
      // The owner is fixed: an edit keeps the item's own; its kind must still be one of that owner type's.
      if (postedKind !== null && !(itemKindsFor(current.owner_type) as readonly string[]).includes(postedKind)) fieldErrors.kind = "invalid_choice";
    } else if (postedOwner) {
      const crew = await guardedRead("crew options", () => listCrewOptions(organizationId));
      const offered = { driver: crew.drivers, truck: crew.trucks, trailer: crew.trailers }[postedOwner.type].map((o) => o.value);
      if (!offered.includes(postedOwner.id)) fieldErrors.owner = "invalid_choice";
    }
    // One live item per owner and kind (`other` excepted): say so next to the kind before the database refuses.
    const ownerType = current?.owner_type ?? (fieldErrors.owner ? null : postedOwner?.type);
    const ownerId = current ? (current.driver_id ?? current.truck_id ?? current.trailer_id)! : fieldErrors.owner ? null : postedOwner?.id;
    if (postedKind !== null && !fieldErrors.kind && postedKind !== "other" && ownerType && ownerId) {
      const { data, error } = await supabase
        .from("compliance_items")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("owner_type", ownerType)
        .eq(OWNER_COLUMN[ownerType], ownerId)
        .eq("kind", postedKind)
        .is("archived_at", null)
        .neq("id", id ?? "00000000-0000-0000-0000-000000000000")
        .limit(1);
      if (error) throw new ReadFailed(`duplicate check: ${error.message}`);
      if ((data ?? []).length > 0) fieldErrors.kind = "paper_on_file";
    }
  } catch (e) {
    if (!(e instanceof ReadFailed)) throw e;
    return { error: "save_failed", values };
  }
  if (!parsed.ok || Object.keys(fieldErrors).length > 0) return { fieldErrors, values };
  const v = parsed.value;

  const fields = { kind: v.kind, title: v.title, expires_on: v.expires_on, note: v.note };
  const result =
    current !== null
      ? await updateRecord(ctx, COMPLIANCE_ITEMS_TABLE, current.id, updatedAt as string, fields)
      : await insertRecord(ctx, COMPLIANCE_ITEMS_TABLE, { owner_type: v.owner_type, [OWNER_COLUMN[v.owner_type]]: v.owner_id, ...fields });
  if (!result.ok) {
    if (result.state.saved) revalidatePapers();
    const dup = result.state.fieldErrors?.kind === "duplicate";
    return { ...result.state, ...(dup ? { fieldErrors: { kind: "paper_on_file" } } : {}), values };
  }
  revalidatePapers();
  redirect(paperReturn(form.get("returnTo")));
}

/**
 * Archive (`archived` true: it leaves the lists, the cards and the load
 * warnings) or restore a compliance item. Restoring is refused while another
 * live item of the same owner and kind exists. An item already in that state is left alone.
 */
export async function setComplianceItemArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("safety", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const r = await setArchived({ supabase: await createClient(), organizationId: s.organization.id }, COMPLIANCE_ITEMS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidatePapers();
    throw archiveError(r.state, archived);
  }
  revalidatePapers();
}

/**
 * Create (no `id`) or edit (`id` and the row's raw `updated_at`) an accident.
 * The driver, truck and trailer must be ones the form offered (or, on an
 * edit, the accident's own); the load is found by its number in the room
 * (`load_number_unknown` otherwise). On success, back to the list with the
 * accident open.
 */
export async function saveAccident(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseAccidentForm(form, s.timezone);
  // Every field error in one pass (ACC-5): the crew and load checks below run
  // on the references the form read even when another field is refused.
  const parseErrors: Record<string, string> = parsed.ok ? {} : parsed.fieldErrors;
  const posted = (key: "driver_id" | "truck_id" | "trailer_id" | "load_number"): string | null => {
    if (parsed.ok) return parsed.value[key];
    if (parseErrors[key]) return null;
    const t = String(form.get(key) ?? "").trim();
    if (t === "") return null;
    return key === "load_number" ? t.toUpperCase() : t.toLowerCase();
  };
  const refs = { driver_id: posted("driver_id"), truck_id: posted("truck_id"), trailer_id: posted("trailer_id") };
  const loadNumber = posted("load_number");

  const rawId = form.get("id");
  const id = rawId === null || rawId === "" ? null : rawId;
  const updatedAt = form.get("updated_at");
  if (id !== null && (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "")) return { error: "invalid_input", values };

  const organizationId = s.organization.id;
  let loadId: string | null = null;
  let storedOccurredAt: string | null = null;
  try {
    const [crew, current] = await Promise.all([
      guardedRead("crew options", () => listCrewOptions(organizationId)),
      id === null ? Promise.resolve(null) : guardedRead("accident read", () => getAccident(organizationId, id)),
    ]);
    if (id !== null && (!current || current.archived_at !== null)) return { error: "not_found", values };
    storedOccurredAt = current?.occurred_at ?? null;
    const errors: Record<string, string> = { ...parseErrors };
    const offered = checkOffered(
      refs,
      { driver_id: crew.drivers.map((o) => o.value), truck_id: crew.trucks.map((o) => o.value), trailer_id: crew.trailers.map((o) => o.value) },
      current ? { driver_id: current.driver_id, truck_id: current.truck_id, trailer_id: current.trailer_id } : null,
    );
    Object.assign(errors, offered);
    if (loadNumber !== null) {
      if (current && current.load_number === loadNumber) loadId = current.load_id;
      else {
        const load = await guardedRead("load lookup", () => findLoadByNumber(organizationId, loadNumber));
        if (!load) errors.load_number = "load_number_unknown";
        else loadId = load.id;
      }
    }
    if (Object.keys(errors).length > 0) return { fieldErrors: errors, values };
  } catch (e) {
    if (!(e instanceof ReadFailed)) throw e;
    return { error: "save_failed", values };
  }
  if (!parsed.ok) return { fieldErrors: parseErrors, values };

  const { load_number: _typed, ...row } = parsed.value;
  void _typed;
  // The same instant as stored keeps the stored text, so an unchanged time is not a change.
  const occurredAt = storedOccurredAt !== null && Date.parse(storedOccurredAt) === Date.parse(row.occurred_at) ? storedOccurredAt : row.occurred_at;
  const fields = { ...row, occurred_at: occurredAt, load_id: loadId };
  const ctx = { supabase: await createClient(), organizationId };
  const result = id === null ? await insertRecord(ctx, ACCIDENTS_TABLE, fields) : await updateRecord(ctx, ACCIDENTS_TABLE, id, updatedAt as string, fields);
  if (!result.ok) {
    if (result.state.saved) revalidateAccidents();
    return { ...result.state, values };
  }
  revalidateAccidents();
  redirect(savedRecordHref(form.get("returnTo"), ACCIDENTS, result.id, { spec: ACCIDENT_LIST, row: id === null ? { status: "open" } : {}, created: id === null }));
}

/** The live accident's status and raw updated_at in the room; null when missing or archived. A failed read ends as "save_failed". */
async function readLiveAccident(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string, id: string): Promise<{ status: string; updated_at: string } | null> {
  const { data, error } = await supabase.from("accidents").select("status, updated_at").eq("organization_id", organizationId).eq("id", id).is("archived_at", null).maybeSingle();
  if (error) {
    console.error("[safety] accident read failed:", error.code, error.message);
    throw new ReadFailed("accident read");
  }
  return data ?? null;
}

/**
 * Move an open accident to another open status (`id`, its raw `updated_at`,
 * `status`: open, waiting_police_report, waiting_insurance or in_repair).
 * Closing goes through closeAccident. Someone else's change in between is
 * `stale_record`; a missing, archived or closed accident is `not_found`; the
 * same status is a no-op. On success, back to `returnTo` (the card).
 */
export async function setAccidentStatus(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return { error: "invalid_input", values };
  const status = form.get("status");
  if (!isOpenAccidentStatus(status)) return { fieldErrors: { status: "invalid_choice" }, values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  let current: { status: string; updated_at: string } | null;
  try {
    current = await readLiveAccident(supabase, organizationId, id);
  } catch (e) {
    if (!(e instanceof ReadFailed)) throw e;
    return { error: "save_failed", values };
  }
  if (!current || current.status === "closed") return { error: "not_found", values };
  if (current.status === status) return {};
  const { data, error } = await supabase
    .from("accidents")
    .update({ status })
    .eq("organization_id", organizationId)
    .eq("id", id)
    .neq("status", "closed")
    .is("archived_at", null)
    .eq("updated_at", updatedAt)
    .select("id");
  if (error) {
    console.error("[safety] set accident status failed:", error.code, error.message);
    return { error: error.code === "42501" ? "forbidden" : "save_failed", values };
  }
  if ((data ?? []).length !== 1) return { error: "stale_record", values };
  try {
    await recordAuditEvent({ organizationId, entityType: "accident", entityId: id, action: "status", payload: { from: current.status, to: status } });
  } catch {
    revalidateAccidents();
    return { error: "audit_failed", values };
  }
  revalidateAccidents();
  redirect(safeNextPath(form.get("returnTo"), `${ACCIDENTS}?id=${id}`));
}

/**
 * Close an accident from any open status (`id`, its raw `updated_at`, the required
 * `closing_note`): status closed, closed now. Someone else's change in
 * between is `stale_record`; an accident already closed is `not_found`
 * (the card reloads). On success, back to `returnTo` (the card).
 */
export async function closeAccident(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("safety", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || typeof updatedAt !== "string" || updatedAt === "") return { error: "invalid_input", values };
  const note = parseClosingNote(form);
  if (!note.ok) return { fieldErrors: note.fieldErrors, values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  let current: { status: string; updated_at: string } | null;
  try {
    current = await readLiveAccident(supabase, organizationId, id);
  } catch (e) {
    if (!(e instanceof ReadFailed)) throw e;
    return { error: "save_failed", values };
  }
  if (!current || current.status === "closed") return { error: "not_found", values };
  const { data, error } = await supabase
    .from("accidents")
    .update({ status: "closed", closed_at: new Date().toISOString(), closing_note: note.note })
    .eq("organization_id", organizationId)
    .eq("id", id)
    .neq("status", "closed")
    .is("archived_at", null)
    .eq("updated_at", updatedAt)
    .select("id");
  if (error) {
    // The database's own rule (migration 0025): a close without a note is refused by name.
    if (error.message.includes("closing_note_required")) return { fieldErrors: { closing_note: "closing_note_required" }, values };
    console.error("[safety] close accident failed:", error.code, error.message);
    return { error: error.code === "42501" ? "forbidden" : "save_failed", values };
  }
  if ((data ?? []).length !== 1) return { error: "stale_record", values };
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY_ACCIDENT, entityId: id, action: "close", payload: { note: note.note, from: current.status } });
  } catch {
    revalidateAccidents();
    return { error: "audit_failed", values };
  }
  revalidateAccidents();
  redirect(safeNextPath(form.get("returnTo"), `${ACCIDENTS}?tab=closed&id=${id}`));
}

/** Reopen a closed accident: status open, the closing time cleared (the closing note stays on file). */
export async function reopenAccident(roomId: string, id: string): Promise<void> {
  const s = await assertModule("safety", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id)) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("accidents")
    .update({ status: "open", closed_at: null })
    .eq("organization_id", organizationId)
    .eq("id", id)
    .eq("status", "closed")
    .is("archived_at", null)
    .select("id");
  if (error) {
    console.error("[safety] reopen accident failed:", error.code, error.message);
    throw new ActionError(error.code === "42501" ? "forbidden" : "save_failed");
  }
  if ((data ?? []).length !== 1) throw new ActionError("not_found");
  await recordAuditEvent({ organizationId, entityType: ENTITY_ACCIDENT, entityId: id, action: "reopen", payload: {} });
  revalidateAccidents();
}

/** Archive (`archived` true) or restore an accident. */
export async function setAccidentArchived(roomId: string, id: string, archived: boolean): Promise<void> {
  const s = await assertModule("safety", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id) || typeof archived !== "boolean") throw new ActionError("invalid_input");
  const r = await setArchived({ supabase: await createClient(), organizationId: s.organization.id }, ACCIDENTS_TABLE, id, archived);
  if (!r.ok) {
    if (r.state.saved) revalidateAccidents();
    throw archiveError(r.state, archived);
  }
  revalidateAccidents();
}
