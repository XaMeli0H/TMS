"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "./action-error";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom, roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { withValues } from "@/lib/errors/messages";
import { loadErrorField } from "@/lib/loads/db-errors";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { parseHomeTimeForm } from "@/lib/planner/home-time";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

// Home time (colleague point 6, migration 0051). The rules live in
// save_driver_home_time and archive_driver_home_time; these actions guard,
// read the form, call the function with the session's room, turn its codes
// into form errors (with the load or the dates they name) and audit.

type DbError = { code?: string; message: string; details?: string | null };

const PERIOD = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;
const PLAIN = new Set(["forbidden", "not_found", "invalid_input", "invalid_choice"]);

/** The database's refusal as a form result; an unknown one is logged. */
function refusal(error: DbError, values: Record<string, string>): FormState {
  if (error.code === "42501") return { error: "forbidden", values };
  const code = error.message;
  if (code === "home_time_load_conflict" && error.details) return { error: withValues("home_time_load_conflict", error.details), values };
  if (code === "home_time_overlap") {
    const m = PERIOD.exec(error.details ?? "");
    return { error: m ? withValues("home_time_overlap", m[1], m[2]) : code, values };
  }
  if ((code === "invalid_input" || code === "invalid_choice") && loadErrorField(error)) {
    return { fieldErrors: { [loadErrorField(error)!]: code }, values };
  }
  if (PLAIN.has(code)) return { error: code, values };
  console.error("[planner] home time save failed:", error.code, error.message);
  return { error: "save_failed", values };
}

function refresh(): void {
  for (const path of ["/planner", "/loads"]) revalidatePath(path);
}

/** Adds or changes a home time period (fields id, driver_id, starts_on, ends_on, note). */
export async function saveHomeTime(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("dispatch", "edit");
  if (roomChanged(s, form)) return { error: "room_changed", values: formValues(form) };
  const values = formValues(form);
  const parsed = parseHomeTimeForm(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const v = parsed.value;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_driver_home_time", {
    p_org: s.organization.id, p_id: v.id, p_driver: v.driverId, p_starts: v.startsOn, p_ends: v.endsOn, p_note: v.note,
  });
  if (error) return refusal(error, values);
  refresh();
  try {
    await recordAuditEvent({
      organizationId: s.organization.id, entityType: "driver_home_time", entityId: String(data), action: "driver_home_time.saved",
      payload: { driver_id: v.driverId, starts_on: v.startsOn, ends_on: v.endsOn },
    });
  } catch (e) {
    console.error("[planner] home time saved but not audited:", e instanceof Error ? e.message : e);
    return { error: "audit_failed", values: {} };
  }
  return {};
}

/** Archives a period: the driver is free on those days again. */
export async function archiveHomeTime(roomId: string, id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const s = await assertModule("dispatch", "edit");
  assertRoom(s, roomId);
  if (!isUuid(id)) throw new ActionError("not_found");
  const supabase = await createClient();
  const { error } = await supabase.rpc("archive_driver_home_time", { p_org: s.organization.id, p_id: id });
  if (error) {
    const r = refusal(error, {});
    return { ok: false, error: r.error ?? "save_failed" };
  }
  refresh();
  try {
    await recordAuditEvent({ organizationId: s.organization.id, entityType: "driver_home_time", entityId: id, action: "driver_home_time.archived" });
  } catch (e) {
    console.error("[planner] home time archived but not audited:", e instanceof Error ? e.message : e);
    return { ok: false, error: "audit_failed" };
  }
  return { ok: true };
}
