"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { dialogClosedHref } from "@/lib/equipment/assignments";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Hook a trailer to a truck, unhook it, or hook it to a driver's truck. The rules live in
// the database (hook_trailer / unhook_trailer); these actions guard, call the function with
// the session's room, map its codes and audit. A failed read ends as the form state "save_failed".
// On success they go back to the posted page (`returnTo`, same origin, else the Fleet board)
// with the dialog params dropped, as assignEquipment does.

const ENTITY = "truck";
const NOTE_MAX = 500;
const TRAILER_OPEN_KEY = "truck_trailer_hooks_trailer_open_key";
const TRUCK_OPEN_KEY = "truck_trailer_hooks_truck_open_key";
/** Where a saved form goes: the posted page with the dialog closed. */
const done = (form: FormData): never => redirect(dialogClosedHref(form.get("returnTo"), "/fleet"));
const revalidate = () => {
  revalidatePath("/fleet");
  revalidatePath("/trucks");
  revalidatePath("/trailers");
  revalidatePath("/drivers");
};

/**
 * Refusals about the data (hooked, archived, gone meanwhile): the page under the dialog is stale,
 * so it is refreshed and the error comes with the current state. A refused user or a broken call is not.
 */
const STALE = new Set(["not_found", "trailer_taken", "asset_archived", "driver_has_no_truck", "hook_changed"]);
function failed(error: string, values: Record<string, string>): FormState {
  if (STALE.has(error)) revalidate();
  return { error, values };
}

class ReadFailed extends Error {}

async function readOne<T>(what: string, q: PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>): Promise<T | null> {
  const { data, error } = await q;
  if (error) {
    console.error(`[trailer-hooks] ${what} failed:`, error.code, error.message);
    throw new ReadFailed(what);
  }
  return (data as T | null) ?? null;
}

/** The note as posted: trimmed, empty is null; undefined when over the limit. */
function readNote(form: FormData): string | null | undefined {
  const raw = form.get("note");
  const note = typeof raw === "string" ? raw.trim() : "";
  if (note.length > NOTE_MAX) return undefined;
  return note === "" ? null : note;
}

const str = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

/**
 * What the dialog showed (0057): field `seen` = "1", then `seen_trailer_truck` (the truck the trailer
 * was on) and `seen_truck_trailer` (the trailer the truck had), each an id or empty for none.
 * null = the form sent nothing (the database does not check); undefined = a malformed id.
 */
type Seen = { trailerTruck: string | null; truckTrailer: string | null };
function readSeen(form: FormData): Seen | null | undefined {
  if (str(form, "seen") !== "1") return null;
  const id = (key: string): string | null | undefined => {
    const v = str(form, key);
    if (v === "") return null;
    return isUuid(v) ? v : undefined;
  };
  const trailerTruck = id("seen_trailer_truck");
  const truckTrailer = id("seen_truck_trailer");
  if (trailerTruck === undefined || truckTrailer === undefined) return undefined;
  return { trailerTruck, truckTrailer };
}

function hookErrorCode(err: { code?: string; message: string }): string {
  if (err.code === "42501") return "forbidden";
  // P0002, or a bare raise (P0001) as release_equipment does; a hook already ended is gone for the user too.
  if (err.code === "P0002" || err.message === "not_found" || err.message === "already_closed") return "not_found";
  if (err.message === "trailer_taken") return "trailer_taken";
  if (err.message === "asset_archived") return "asset_archived";
  // 0057: the trailer or the truck is not as the dialog showed it.
  if (err.message === "hook_changed") return "hook_changed";
  // The function's own input checks (a missing id, a note over its limit), if the action's ever miss one.
  if (err.message === "invalid_input") return "invalid_input";
  // The open-hook index, if a race ever gets past the function's locks: someone else hooked the trailer.
  if (err.code === "23505" && err.message.includes(`"${TRAILER_OPEN_KEY}"`)) return "trailer_taken";
  // The same for the truck: it got another trailer meanwhile (hook_trailer unhooks the old one first, so only a
  // race past the locks gets here); the person checks again, as for hook_changed.
  if (err.code === "23505" && err.message.includes(`"${TRUCK_OPEN_KEY}"`)) return "hook_changed";
  console.error("[trailer-hooks] rpc failed:", err.code, err.message);
  return "save_failed";
}

/** A trailer's or truck's unit number for the audit line. A failed read is logged and gives null: the hook is written. */
async function trailerUnit(supabase: SupabaseClient, organizationId: string, id: string, table: "trailers" | "trucks" = "trailers"): Promise<string | null> {
  try {
    // Literal table names, so the room-scope scanner can see each read.
    const query = table === "trucks"
      ? supabase.from("trucks").select("unit_number").eq("organization_id", organizationId).eq("id", id).maybeSingle()
      : supabase.from("trailers").select("unit_number").eq("organization_id", organizationId).eq("id", id).maybeSingle();
    const row = await readOne<{ unit_number: string }>("unit read", query);
    return row?.unit_number ?? null;
  } catch (e) {
    if (e instanceof ReadFailed) return null;
    throw e;
  }
}

/** The shared tail: read the trailer's open hook, call hook_trailer, audit, revalidate. */
async function doHook(form: FormData, organizationId: string, truckId: string, trailerId: string, takeOver: boolean, note: string | null, seen: Seen | null, values: Record<string, string>): Promise<FormState> {
  const supabase = await createClient();
  // Before the call, for the audit: the trailer's open hook and the truck's. The same hook back means nothing
  // changed (not audited); the trailer's hook on another truck is the truck it was taken from; the truck's hook
  // with another trailer is the trailer that comes off.
  let current: { id: string; truck_id: string } | null;
  let onTruck: { trailer_id: string } | null;
  try {
    [current, onTruck] = await Promise.all([
      readOne<{ id: string; truck_id: string }>("trailer hook read", supabase.from("truck_trailer_hooks").select("id, truck_id").eq("organization_id", organizationId).eq("trailer_id", trailerId).is("ended_at", null).maybeSingle()),
      readOne<{ trailer_id: string }>("truck hook read", supabase.from("truck_trailer_hooks").select("trailer_id").eq("organization_id", organizationId).eq("truck_id", truckId).is("ended_at", null).maybeSingle()),
    ]);
  } catch (e) {
    if (e instanceof ReadFailed) return { error: "save_failed", values };
    throw e;
  }
  const { data: hookId, error } = await supabase.rpc("hook_trailer", {
    p_organization_id: organizationId,
    p_truck_id: truckId,
    p_trailer_id: trailerId,
    p_take_over: takeOver,
    p_note: note,
    p_seen: seen !== null,
    p_seen_trailer_truck: seen?.trailerTruck ?? null,
    p_seen_truck_trailer: seen?.truckTrailer ?? null,
  });
  if (error) return failed(hookErrorCode(error), values);
  if (current?.id !== hookId) {
    const takenFrom = current && current.truck_id !== truckId ? current.truck_id : null;
    const replaced = onTruck && onTruck.trailer_id !== trailerId ? onTruck.trailer_id : null;
    try {
      const [unit, takenFromUnit, replacedUnit] = await Promise.all([
        trailerUnit(supabase, organizationId, trailerId),
        takenFrom ? trailerUnit(supabase, organizationId, takenFrom, "trucks") : null,
        replaced ? trailerUnit(supabase, organizationId, replaced) : null,
      ]);
      await recordAuditEvent({
        organizationId,
        entityType: ENTITY,
        entityId: truckId,
        action: "trailer_hooked",
        payload: {
          truck_id: truckId,
          trailer_id: trailerId,
          trailer_unit: unit,
          took_over_from_truck_id: takenFrom,
          took_over_from_truck_unit: takenFromUnit,
          replaced_trailer_id: replaced,
          replaced_trailer_unit: replacedUnit,
        },
      });
    } catch (e) {
      revalidate();
      if (e instanceof ActionError) return { error: "audit_failed", values };
      throw e;
    }
  }
  revalidate();
  return done(form);
}

/** Hook a trailer to a truck of the active room (fields truck_id, trailer_id, take_over, note, returnTo). */
export async function hookTrailer(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trucks", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const truckId = str(form, "truck_id");
  const trailerId = str(form, "trailer_id");
  const note = readNote(form);
  const seen = readSeen(form);
  if (!isUuid(truckId) || !isUuid(trailerId) || note === undefined || seen === undefined) return { error: "invalid_input", values };
  return doHook(form, s.organization.id, truckId, trailerId, form.get("take_over") === "on", note, seen, values);
}

/** End an open hook of the active room (fields hook_id, returnTo). */
export async function unhookTrailer(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trucks", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const hookId = str(form, "hook_id");
  if (!isUuid(hookId)) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();

  let row: { truck_id: string; trailer_id: string } | null;
  try {
    row = await readOne("hook read", supabase.from("truck_trailer_hooks").select("truck_id, trailer_id").eq("organization_id", organizationId).eq("id", hookId).is("ended_at", null).maybeSingle());
  } catch (e) {
    if (e instanceof ReadFailed) return { error: "save_failed", values };
    throw e;
  }
  if (!row) return failed("not_found", values);

  const { error } = await supabase.rpc("unhook_trailer", { p_organization_id: organizationId, p_hook_id: hookId });
  if (error) return failed(hookErrorCode(error), values);
  try {
    await recordAuditEvent({
      organizationId,
      entityType: ENTITY,
      entityId: row.truck_id,
      action: "trailer_unhooked",
      payload: { truck_id: row.truck_id, trailer_id: row.trailer_id, trailer_unit: await trailerUnit(supabase, organizationId, row.trailer_id), hook_id: hookId },
    });
  } catch (e) {
    revalidate();
    if (e instanceof ActionError) return { error: "audit_failed", values };
    throw e;
  }
  revalidate();
  return done(form);
}

/**
 * Hook a trailer to the truck a driver is on (fields trailer_id, driver_id, take_over, note, returnTo). Either seat:
 * a driver has at most one open truck row (equipment_assignments_driver_open_key, 0005).
 */
export async function hookTrailerToDriver(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("trucks", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const driverId = str(form, "driver_id");
  const trailerId = str(form, "trailer_id");
  const note = readNote(form);
  const seen = readSeen(form);
  // The driver's truck the dialog showed (empty = none): another truck now is a change the person did not see.
  const seenTruck = str(form, "seen_truck");
  if (!isUuid(driverId) || !isUuid(trailerId) || note === undefined || seen === undefined || (seenTruck !== "" && !isUuid(seenTruck))) {
    return { error: "invalid_input", values };
  }
  const organizationId = s.organization.id;
  const supabase = await createClient();

  let truck: { truck_id: string } | null;
  try {
    truck = await readOne(
      "driver truck read",
      supabase.from("equipment_assignments").select("truck_id").eq("organization_id", organizationId).eq("driver_id", driverId).eq("asset_type", "truck").is("ended_at", null).maybeSingle(),
    );
  } catch (e) {
    if (e instanceof ReadFailed) return { error: "save_failed", values };
    throw e;
  }
  if (!truck?.truck_id) return failed("driver_has_no_truck", values);
  if (seen && truck.truck_id !== seenTruck) return failed("hook_changed", values);
  return doHook(form, organizationId, truck.truck_id, trailerId, form.get("take_over") === "on", note, seen, values);
}
