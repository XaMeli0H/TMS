"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertModule } from "@/lib/auth/guards";
import { roomChanged } from "@/lib/auth/room";
import { safeNextPath } from "@/lib/auth/safe-next";
import { recordAuditEvent } from "@/lib/audit/log";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { withValues } from "@/lib/errors/messages";
import { todayIn } from "@/lib/format/datetime";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { escrowRefundRoom } from "@/lib/payroll/calc";
import { PAYROLL_CODE_FIELD, payrollErrorCode, shownPayrollCode } from "@/lib/payroll/db-errors";
import { parsePayItem, parsePayment, parsePayTerms, type PayTermsFields } from "@/lib/payroll/form";
import { PAYROLL_PATH } from "@/lib/payroll/screen";
import { isWeekStart, itemDateWindow } from "@/lib/payroll/week";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { SettlementStatus } from "@/types/database";

// Writes of the payroll module (Phase 10). The rules live in the database
// (migration 0015: the tables' checks, the item guard, and the settlement
// functions, which check payroll:edit in the room themselves); these actions
// guard, read the form, write with the session's room (never a posted one),
// map the stable codes (src/lib/payroll/db-errors.ts) and audit
// (audit_required_rights in migration 0001). A settlement's audit row holds
// its number, the driver and the net only, never a line's amount (design
// note); a one-off item's row holds its kind and day, not its amount.
//
// Every failure is a readable state, never a throw, except the guards'
// refusals: a database error through payrollErrorCode (unknown →
// "save_failed", logged); a failed audit after a successful write →
// "audit_failed" (the change stands).

const TERMS = "driver_pay_terms";
const ITEM = "driver_pay_item";
const SETTLEMENT = "driver_settlement";

/** The state of the payroll forms: FormState, plus how many settlements a build made. */
export type PayrollFormState = FormState & { built?: number };

const revalidate = () => {
  revalidatePath(PAYROLL_PATH);
  revalidatePath("/drivers");
};

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

type DbError = { code?: string; message: string; details?: string | null };

/** A database failure as the form's state: a field error when the code belongs to a field of the form, else the form's error. */
function dbFailure(error: DbError, values: Record<string, string>, what: string, fields: readonly string[] = []): FormState {
  const code = payrollErrorCode(error);
  if (code === null) {
    console.error(`[payroll] ${what} failed:`, error.code, error.message);
    return { error: "save_failed", values };
  }
  const field = PAYROLL_CODE_FIELD[code];
  const shown = shownPayrollCode(code);
  return field !== undefined && fields.includes(field) ? { fieldErrors: { [field]: shown }, values } : { error: shown, values };
}

/** A failed audit after the change: logged; the change stands and the answer is audit_failed. */
function auditFailed(what: string, id: string, action: string, e: unknown): string {
  console.error(`[payroll] ${what} ${id}: ${action} done but not audited:`, e instanceof Error ? e.message : e);
  return "audit_failed";
}

// One writer per entity type, so src/lib/audit/mapping.test.ts resolves each (type, action) pair exactly.
async function auditTerms(organizationId: string, id: string, action: "create" | "update", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: TERMS, entityId: id, action, payload });
    return null;
  } catch (e) {
    return auditFailed(TERMS, id, action, e);
  }
}

async function auditItem(organizationId: string, id: string, action: "create" | "archive", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: ITEM, entityId: id, action, payload });
    return null;
  } catch (e) {
    return auditFailed(ITEM, id, action, e);
  }
}

type SettlementAction = "create" | "recalculate" | "add_item" | "remove_item" | "approve" | "mark_paid" | "mark_sent" | "void";
async function auditSettlementRow(organizationId: string, id: string, action: SettlementAction, payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: SETTLEMENT, entityId: id, action, payload });
    return null;
  } catch (e) {
    return auditFailed(SETTLEMENT, id, action, e);
  }
}

/** `id` (a uuid) and `updated_at` (an ISO instant) of a form on one row, or null. */
function target(form: FormData): { id: string; updatedAt: string } | null {
  const id = form.get("id");
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return null;
  return { id: id.toLowerCase(), updatedAt };
}

/** What the settlement actions read of a settlement, in the session's room. */
type Head = { id: string; settlement_number: string; driver_id: string; status: SettlementStatus; net_cents: number; week_start: string; updated_at: string };
async function head(organizationId: string, id: string): Promise<Head | null | "failed"> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("driver_settlement_list")
    .select("id, settlement_number, driver_id, status, net_cents, week_start, updated_at")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[payroll] settlement read failed:", error.code, error.message);
    return "failed";
  }
  return (data as Head | null) ?? null;
}

/** The audit row of a settlement action: its number, the driver and the net after it (never a line). */
async function auditSettlement(organizationId: string, id: string, action: SettlementAction, fallback: Head): Promise<string | null> {
  const after = await head(organizationId, id);
  const h = after && after !== "failed" ? after : fallback;
  return auditSettlementRow(organizationId, id, action, { settlement_number: h.settlement_number, driver_id: h.driver_id, net_cents: h.net_cents });
}

/**
 * The most an escrow refund for `driverId` may be now (escrowRefundRoom): his
 * balance (a draft's lines included) less the refunds waiting for a
 * settlement; "failed" when a read fails. The database guard (0024) checks
 * the same again under a lock.
 */
async function refundRoom(organizationId: string, driverId: string): Promise<number | "failed"> {
  const supabase = await createClient();
  const [balance, waiting] = await Promise.all([
    supabase.rpc("driver_escrow_balance", { p_org: organizationId, p_driver_id: driverId }),
    supabase
      .from("driver_pay_items")
      .select("amount_cents")
      .eq("organization_id", organizationId)
      .eq("driver_id", driverId)
      .eq("kind", "escrow_refund")
      .is("settlement_id", null)
      .is("archived_at", null)
      .order("id")
      .limit(1000),
  ]);
  if (balance.error || waiting.error) {
    const e = balance.error ?? waiting.error!;
    console.error("[payroll] escrow read failed:", e.code, e.message);
    return "failed";
  }
  const pending = ((waiting.data ?? []) as { amount_cents: number }[]).reduce((a, r) => a + Number(r.amount_cents), 0);
  return escrowRefundRoom(Number(balance.data ?? 0), pending);
}

/** A refused escrow refund as the amount field's error, or null when it fits (or the read failed: the database decides). */
async function refundError(organizationId: string, driverId: string, kind: string, amountCents: number): Promise<string | null> {
  if (kind !== "escrow_refund") return null;
  const room = await refundRoom(organizationId, driverId);
  return room !== "failed" && amountCents > room ? withValues("escrow_refund_over", room) : null;
}

/** Where a driver-card form returns: the posted `returnTo` when it is a /drivers link, else the driver's card. */
function driverReturn(returnTo: unknown, driverId: string): string {
  const back = safeNextPath(returnTo, `/drivers?id=${driverId}`);
  return back.startsWith("/drivers") ? back : `/drivers?id=${driverId}`;
}

/**
 * Create (no `id`; `driver_id`) or edit (`id`, `updated_at`) a driver's pay
 * terms. Rates in dollars per mile, percents with two decimals, escrow in
 * dollars. On success, back to the driver's card (`returnTo`).
 */
export async function savePayTerms(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const organizationId = s.organization.id;
  const parsed = parsePayTerms(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const v = parsed.value;
  const supabase = await createClient();
  const posted = form.get("id");

  if (posted === null || posted === "") {
    const driverId = form.get("driver_id");
    if (!isUuid(driverId)) return { error: "invalid_input", values };
    const { data, error } = await supabase
      .from("driver_pay_terms")
      .insert({ organization_id: organizationId, driver_id: driverId.toLowerCase(), ...v })
      .select("id, driver_id, updated_at")
      .single();
    if (error) {
      // The driver already has terms (someone saved them a moment ago), or is not a driver of this room.
      if (error.code === "23505") return { error: "stale_record", values };
      if (error.code === "23503") return { error: "not_found", values };
      return dbFailure(error, values, "create pay terms");
    }
    const row = data as { id: string; driver_id: string; updated_at: string };
    const failed = await auditTerms(organizationId, row.id, "create", { driver_id: row.driver_id, ...v });
    revalidate();
    if (failed) return { error: failed, values, saved: { id: row.id, updatedAt: row.updated_at } };
    redirect(driverReturn(form.get("returnTo"), row.driver_id));
  }

  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const was = await supabase.from("driver_pay_terms").select("*").eq("organization_id", organizationId).eq("id", t.id).maybeSingle();
  if (was.error) return dbFailure(was.error, values, "read pay terms");
  if (!was.data) return { error: "not_found", values };
  const before = was.data as PayTermsFields & { driver_id: string; updated_at: string };
  if (before.updated_at !== t.updatedAt) return { error: "stale_record", values };
  const { data, error } = await supabase
    .from("driver_pay_terms")
    .update(v)
    .eq("organization_id", organizationId)
    .eq("id", t.id)
    .eq("updated_at", t.updatedAt)
    .select("id, updated_at");
  if (error) return dbFailure(error, values, "update pay terms");
  if ((data ?? []).length !== 1) return { error: "stale_record", values };
  const from: Record<string, unknown> = {};
  const to: Record<string, unknown> = {};
  for (const k of Object.keys(v) as (keyof PayTermsFields)[]) {
    if (String(before[k] ?? null) !== String(v[k] ?? null)) [from[k], to[k]] = [before[k] ?? null, v[k]];
  }
  let failed: string | null = null;
  if (Object.keys(to).length > 0) failed = await auditTerms(organizationId, t.id, "update", { driver_id: before.driver_id, before: from, after: to });
  revalidate();
  if (failed) return { error: failed, values, saved: { id: t.id, updatedAt: (data as { updated_at: string }[])[0].updated_at } };
  redirect(driverReturn(form.get("returnTo"), before.driver_id));
}

/** A one-off amount for a driver (`driver_id`), waiting for his next settlement. Back to the driver's card on success. */
export async function addPayItem(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const organizationId = s.organization.id;
  const driverId = form.get("driver_id");
  if (!isUuid(driverId)) return { error: "invalid_input", values };
  const parsed = parsePayItem(form, itemDateWindow({ today: todayIn(s.timezone) }));
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const over = await refundError(organizationId, driverId.toLowerCase(), parsed.value.kind, parsed.value.amount_cents);
  if (over) return { fieldErrors: { amount: over }, values };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("driver_pay_items")
    .insert({ organization_id: organizationId, driver_id: driverId.toLowerCase(), ...parsed.value })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23503") return { error: "not_found", values };
    return dbFailure(error, values, "create pay item", ["amount", "item_on"]);
  }
  const id = (data as { id: string }).id;
  const failed = await auditItem(organizationId, id, "create", { driver_id: driverId.toLowerCase(), kind: parsed.value.kind, item_on: parsed.value.item_on });
  revalidate();
  if (failed) return { error: failed, values };
  redirect(driverReturn(form.get("returnTo"), driverId.toLowerCase()));
}

/** Archives a waiting item (`id`, `updated_at`): one a settlement took is changed only from that settlement. */
export async function archivePayItem(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const t = target(form);
  if (!t) return { error: "invalid_input" };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const was = await supabase.from("driver_pay_items").select("id, driver_id, kind, item_on, settlement_id, archived_at, updated_at").eq("organization_id", organizationId).eq("id", t.id).maybeSingle();
  if (was.error) return dbFailure(was.error, {}, "read pay item");
  const item = was.data as { id: string; driver_id: string; kind: string; item_on: string; settlement_id: string | null; archived_at: string | null; updated_at: string } | null;
  if (!item || item.archived_at !== null) return { error: "not_found" };
  if (item.settlement_id !== null) return { error: "item_in_settlement" };
  if (item.updated_at !== t.updatedAt) return { error: "stale_record" };
  const { data, error } = await supabase
    .from("driver_pay_items")
    .update({ archived_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", t.id)
    .eq("updated_at", t.updatedAt)
    .is("settlement_id", null)
    .select("id");
  if (error) return dbFailure(error, {}, "archive pay item");
  if ((data ?? []).length !== 1) return { error: "stale_record" };
  const failed = await auditItem(organizationId, t.id, "archive", { driver_id: item.driver_id, kind: item.kind, item_on: item.item_on });
  revalidate();
  return failed ? { error: failed } : {};
}

/** Drafts for every driver of the week (`week`, its Tuesday) with something to pay; answers how many were built. */
export async function buildSettlements(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const week = text(form, "week");
  if (!isWeekStart(week)) return { error: "week_invalid", values };
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("settlement_build", { p_org: organizationId, p_week_start: week });
  if (error) return dbFailure(error, values, "build settlements");
  const made = (data ?? []) as { settlement_id: string; driver_id: string }[];
  let failed: string | null = null;
  for (const m of made) {
    const h = await head(organizationId, m.settlement_id);
    const row = h && h !== "failed" ? h : null;
    const f = await auditSettlementRow(organizationId, m.settlement_id, "create", {
      settlement_number: row?.settlement_number ?? null,
      driver_id: m.driver_id,
      net_cents: row?.net_cents ?? null,
    });
    failed = failed ?? f;
  }
  revalidate();
  return failed ? { error: failed, values, built: made.length } : { built: made.length };
}

/** The shared path of the settlement actions on one settlement (`id`, `updated_at`): guard, room, target, head, the call, the audit. */
async function onSettlement(
  form: FormData,
  action: "recalculate" | "approve" | "mark_sent",
  fn: "settlement_recalculate" | "settlement_approve" | "settlement_mark_sent",
  organizationId: string,
): Promise<FormState> {
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const supabase = await createClient();
  // Named calls: the room scanner reads each function's room argument.
  const { error } =
    fn === "settlement_recalculate"
      ? await supabase.rpc("settlement_recalculate", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt })
      : fn === "settlement_approve"
        ? await supabase.rpc("settlement_approve", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt })
        : await supabase.rpc("settlement_mark_sent", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt });
  if (error) return dbFailure(error, values, action);
  const failed = await auditSettlement(organizationId, t.id, action, was);
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** A draft's lines again from the driver's current terms. */
export async function recalculateSettlement(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return onSettlement(form, "recalculate", "settlement_recalculate", s.organization.id);
}

/** draft → approved. */
export async function approveSettlement(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return onSettlement(form, "approve", "settlement_approve", s.organization.id);
}

/** The sheet was sent to the driver (a mark; nothing is sent from here). */
export async function markSettlementSent(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  return onSettlement(form, "mark_sent", "settlement_mark_sent", s.organization.id);
}

/** A one-off line on a draft (fields `kind`, `item_on`, `amount` in dollars, `note`, `load_id`). Field errors land on those fields. */
export async function addSettlementItem(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const parsed = parsePayItem(form, itemDateWindow({ weekStart: was.week_start }));
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const v = parsed.value;
  const over = await refundError(organizationId, was.driver_id, v.kind, v.amount_cents);
  if (over) return { fieldErrors: { amount: over }, values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("settlement_add_item", {
    p_org: organizationId,
    p_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_kind: v.kind,
    p_item_on: v.item_on,
    p_amount_cents: v.amount_cents,
    p_note: v.note,
    p_load_id: v.load_id,
  });
  if (error) return dbFailure(error, values, "add settlement item", ["kind", "amount", "item_on"]);
  const failed = await auditSettlement(organizationId, t.id, "add_item", was);
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** Takes a one-off line (`item_id`) off a draft; the item waits for the next settlement. */
export async function removeSettlementItem(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  const item = form.get("item_id");
  if (!t || !isUuid(item)) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("settlement_remove_item", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt, p_item_id: item.toLowerCase() });
  if (error) return dbFailure(error, values, "remove settlement item");
  const failed = await auditSettlement(organizationId, t.id, "remove_item", was);
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** approved → paid (fields `paid_on`, `payment_method`, `payment_reference`). Field errors land on them. */
export async function markSettlementPaid(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const parsed = parsePayment(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("settlement_mark_paid", {
    p_org: organizationId,
    p_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_paid_on: parsed.value.paid_on,
    p_method: parsed.value.method,
    p_reference: parsed.value.reference,
  });
  if (error) return dbFailure(error, values, "mark settlement paid", ["paid_on", "payment_method"]);
  const failed = await auditSettlement(organizationId, t.id, "mark_paid", was);
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** Void with a note (`note`, required). Its loads and items are free again. */
export async function voidSettlement(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("payroll", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form);
  if (!t) return { error: "invalid_input", values };
  const organizationId = s.organization.id;
  const was = await head(organizationId, t.id);
  if (was === "failed") return { error: "save_failed", values };
  if (!was) return { error: "not_found", values };
  const supabase = await createClient();
  const { error } = await supabase.rpc("settlement_void", { p_org: organizationId, p_id: t.id, p_expected_updated_at: t.updatedAt, p_note: text(form, "note") });
  if (error) return dbFailure(error, values, "void settlement", ["note"]);
  const failed = await auditSettlement(organizationId, t.id, "void", was);
  revalidate();
  return failed ? { error: failed, values } : {};
}
