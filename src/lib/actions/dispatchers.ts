"use server";

// Reassigning dispatchers (spec §3): drivers (and optionally their open loads) or
// loads to another dispatcher, or to none. The functions check the rights and the
// target in the database and return every changed row; each gets its own audit event.
import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { assertModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { parseReassignResult, reassignChange, reassignResultText } from "@/lib/dispatchers/reassign";
import type { ReassignResult } from "@/lib/dispatchers/types";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

export type ReassignState = FormState & { done?: string };

const MAX_IDS = 500;

function ids(form: FormData, key: string): string[] | null {
  const all = [...new Set(form.getAll(key).map(String))];
  if (all.length === 0 || all.length > MAX_IDS || !all.every(isUuid)) return null;
  return all;
}

/** The target member: "" is No dispatcher (null); anything else must be a uuid. */
function target(form: FormData): { ok: true; to: string | null } | { ok: false } {
  const raw = String(form.get("dispatcher_member_id") ?? "").trim();
  if (raw === "") return { ok: true, to: null };
  return isUuid(raw) ? { ok: true, to: raw } : { ok: false };
}

function refusal(error: { code?: string; message: string }): string {
  if (error.code === "42501") return "forbidden";
  if (error.message === "invalid_choice") return "invalid_choice";
  if (error.message === "invalid_input") return "invalid_input";
  console.error("[dispatchers] reassign failed:", error.code, error.message);
  return "save_failed";
}

function revalidate() {
  revalidatePath("/drivers");
  revalidatePath("/loads");
  revalidatePath("/planner");
}

async function audit(organizationId: string, to: string | null, r: ReassignResult): Promise<void> {
  for (const d of r.drivers) {
    await recordAuditEvent({ organizationId, entityType: "driver", entityId: d.id, action: "update", payload: reassignChange("fleet_manager_member_id", d.from, to) });
  }
  for (const l of r.loads) {
    await recordAuditEvent({ organizationId, entityType: "load", entityId: l.id, action: "update", payload: reassignChange("dispatcher_member_id", l.from, to) });
  }
}

async function finish(organizationId: string, to: string | null, data: unknown, values: Record<string, string>): Promise<ReassignState> {
  const r = parseReassignResult(data);
  try {
    await audit(organizationId, to, r);
  } catch (e) {
    revalidate();
    if (e instanceof ActionError) return { error: "audit_failed", values };
    throw e;
  }
  revalidate();
  return { done: reassignResultText(r.counts) };
}

export async function reassignDrivers(_prev: ReassignState, form: FormData): Promise<ReassignState> {
  const s = await assertModule("drivers", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const moveLoads = form.get("move_loads") === "on";
  if (moveLoads && !hasModuleAccess(s, "loads", "edit")) throw new ActionError("forbidden");
  const driverIds = ids(form, "driver_id");
  if (!driverIds) return { error: "invalid_input", values };
  const t = target(form);
  if (!t.ok) return { error: "invalid_choice", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("reassign_drivers_dispatcher", { p_org: organizationId, p_driver_ids: driverIds, p_to: t.to, p_move_loads: moveLoads });
  if (error) return { error: refusal(error), values };
  return finish(organizationId, t.to, data, values);
}

export async function reassignLoads(_prev: ReassignState, form: FormData): Promise<ReassignState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const loadIds = ids(form, "load_id");
  if (!loadIds) return { error: "invalid_input", values };
  const t = target(form);
  if (!t.ok) return { error: "invalid_choice", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("reassign_loads_dispatcher", { p_org: organizationId, p_load_ids: loadIds, p_to: t.to });
  if (error) return { error: refusal(error), values };
  return finish(organizationId, t.to, data, values);
}
