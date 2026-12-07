"use server";

import { revalidatePath } from "next/cache";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { recordAuditEvent } from "@/lib/audit/log";
import { parseDollarsToCents } from "@/lib/format/money";
import { loadErrorCode } from "@/lib/loads/db-errors";
import { MAX_PENDING_CENTS, PENDING_KINDS } from "@/lib/loads/pending-charges";
import { TEXT_LIMITS } from "@/lib/loads/validate";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import { notifyAfterAction } from "@/lib/notifications/server";

// Pending charges (0047). The rules live in pending_charge_add and
// pending_charge_decide; these actions guard, read the form, call the function
// with the session's room, map its codes and audit.

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** A refusal of either function as a form error code; an unknown one is logged. */
function refusal(error: { code?: string; message: string }, what: string, full: string): string {
  if (error.code === "P0001" && error.message === "too_many") return full;
  const code = loadErrorCode(error);
  if (code === "charges_locked") return "pending_locked";
  if (code === "load_cancelled") return "pending_tonu_only";
  if (code === null) console.error(`[loads] ${what} failed:`, error.code, error.message);
  return code ?? "save_failed";
}

/** One audit row; false when it failed (logged): the change stands. */
async function audit(organizationId: string, loadId: string, action: string, payload: Record<string, unknown>): Promise<boolean> {
  try {
    await recordAuditEvent({ organizationId, entityType: "load", entityId: loadId, action, payload });
    return true;
  } catch (e) {
    console.error(`[loads] load ${loadId}: ${action} saved but not audited:`, e instanceof Error ? e.message : e);
    return false;
  }
}

/** Adds a pending charge (fields load_id, kind, amount in dollars, description). */
export async function addPendingCharge(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed", values: formValues(form) };
  const values = formValues(form);
  const loadId = form.get("load_id");
  if (!isUuid(loadId)) return { error: "not_found", values };
  const kind = PENDING_KINDS.find((k) => k.value === form.get("kind"))?.value;
  const amount = text(form, "amount");
  const cents = parseDollarsToCents(amount);
  const description = text(form, "description");
  const fieldErrors: Record<string, string> = {};
  if (!kind) fieldErrors.kind = "invalid_choice";
  if (amount === "") fieldErrors.amount = "required";
  else if (cents === null || cents < 1 || cents > MAX_PENDING_CENTS) fieldErrors.amount = "invalid_money";
  if (description.length > TEXT_LIMITS.description) fieldErrors.description = "too_long";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("pending_charge_add", { p_org: s.organization.id, p_load_id: loadId, p_kind: kind, p_amount_cents: cents, p_description: description || null });
  if (error) return { error: refusal(error, "pending charge add", "pending_too_many"), values };
  const recorded = await audit(s.organization.id, loadId, "pending_add", { kind, amount_cents: cents });
  await notifyAfterAction(s.organization.id, ["pending_charge_added"], { type: "load", id: loadId });
  revalidatePath("/loads");
  // No values: the row is saved, and posting the form again would add it twice.
  return recorded ? {} : { error: "audit_failed", values: {} };
}

/** Approves or rejects a pending charge (fields id, decision). One decided before is left as it is, silently. */
export async function decidePendingCharge(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("loads", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const id = form.get("id");
  const decision = form.get("decision");
  if (!isUuid(id)) return { error: "not_found" };
  if (decision !== "approve" && decision !== "reject") return { error: "invalid_choice" };

  const supabase = await createClient();
  const row = await supabase.from("load_pending_charges").select("load_id, kind, amount_cents").eq("organization_id", s.organization.id).eq("id", id).maybeSingle();
  if (row.error) {
    console.error("[loads] pending charge read failed:", row.error.code, row.error.message);
    return { error: "save_failed" };
  }
  if (!row.data) return { error: "not_found" };
  const { load_id, kind, amount_cents } = row.data as { load_id: string; kind: string; amount_cents: number };
  const { data, error } = await supabase.rpc("pending_charge_decide", { p_org: s.organization.id, p_id: id, p_approve: decision === "approve" });
  if (error) return { error: refusal(error, "pending charge decision", "too_many_charges") };
  let recorded = true;
  if (data !== "unchanged") recorded = await audit(s.organization.id, load_id, data === "approved" ? "pending_approve" : "pending_reject", { kind, amount_cents });
  revalidatePath("/loads");
  return recorded ? {} : { error: "audit_failed" };
}
