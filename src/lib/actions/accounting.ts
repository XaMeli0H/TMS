"use server";

import { revalidatePath } from "next/cache";
import { roomChanged } from "@/lib/auth/room";
import { assertModule } from "@/lib/auth/guards";
import { recordAuditEvent } from "@/lib/audit/log";
import { isCalendarDate } from "@/lib/accounting/dates";
import { accountingErrorCode, accountingErrorField } from "@/lib/accounting/db-errors";
import { MAX_FACTOR_NAME } from "@/lib/accounting/factor";
import { isPaymentMethod, MAX_PAYMENT_REFERENCE, MAX_VOID_REASON } from "@/lib/accounting/model";
import { parseQboItemNames, QBO_LINE_KINDS, QBO_MAX_INVOICES_PER_FILE } from "@/lib/accounting/qbo";
import { parseAccountingSettings, type AccountingSettingsInput } from "@/lib/accounting/settings";
import { parseDollarsToCents } from "@/lib/format/money";
import { isIsoInstant } from "@/lib/loads/status-machine";
import { formValues, type FormState } from "@/lib/masterdata/form";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";
import type { InvoiceStatus, PaymentMethod } from "@/types/database";

// Writes of the accounting module (Phase 5). The rules live in the database
// (migration 0010: invoice_create, invoice_mark_paid, invoice_void, which
// check accounting:edit in the room themselves; the settings table's
// policies, admin:edit); these actions guard, read the form, call with the
// session's room (never a posted one), map the stable codes
// (src/lib/accounting/db-errors.ts) and audit (entity "invoice" or
// "accounting_settings", audit_required_rights in migration 0001).
//
// Every failure is a readable state, never a throw, except the guards'
// refusals: a database error through accountingErrorCode (unknown →
// "save_failed", logged); a failed audit after a successful write →
// "audit_failed" (the change stands).
//
// The invoice forms post the LOAD's updated_at as `updated_at`: the functions
// compare the load's version (the screens list a load with its invoice).

const ENTITY = "invoice";

/** What the invoice forms return; `invoiceId` names the invoice a successful create issued. */
export type AccountingFormState = FormState & { invoiceId?: string };

const revalidate = () => {
  revalidatePath("/accounting");
  revalidatePath("/loads");
};

const text = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

type DbError = { code?: string; message: string; details?: string | null };

/** A database failure as the form's state: a field error when the error names one of `fields` (DETAIL or `codeField`), else the form's error. */
function dbFailure(error: DbError, values: Record<string, string>, what: string, codeField: Record<string, string> = {}): AccountingFormState {
  const code = accountingErrorCode(error);
  if (code === null) {
    console.error(`[accounting] ${what} failed:`, error.code, error.message);
    return { error: "save_failed", values };
  }
  const field = accountingErrorField(error) ?? codeField[code] ?? null;
  return field !== null ? { fieldErrors: { [field]: code }, values } : { error: code, values };
}

/** The audit row of an invoice change that has already happened; on failure the change stands and the answer is audit_failed. */
async function audited(organizationId: string, invoiceId: string, action: "create" | "mark_paid" | "void" | "factor" | "unfactor", payload: Record<string, unknown>): Promise<string | null> {
  try {
    await recordAuditEvent({ organizationId, entityType: ENTITY, entityId: invoiceId, action, payload });
    return null;
  } catch (e) {
    console.error(`[accounting] invoice ${invoiceId}: ${action} done but not audited:`, e instanceof Error ? e.message : e);
    return "audit_failed";
  }
}

/** The invoice a payment or void names, read in the session's room: its load and number. */
type InvoiceHead = { id: string; load_id: string; invoice_number: string; status: InvoiceStatus; total_cents: number };
async function invoiceHead(organizationId: string, id: string): Promise<InvoiceHead | null | "failed"> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invoice_list")
    .select("id, load_id, invoice_number, status, total_cents")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[accounting] invoice read failed:", error.code, error.message);
    return "failed";
  }
  return (data as InvoiceHead | null) ?? null;
}

/** `<key>` (a uuid) and `updated_at` (the load's, an ISO instant) of an invoice form, or null when either is missing or malformed. */
function target(form: FormData, key: "load_id" | "id"): { id: string; updatedAt: string } | null {
  const id = form.get(key);
  const updatedAt = form.get("updated_at");
  if (!isUuid(id) || !isIsoInstant(updatedAt)) return null;
  return { id: id.toLowerCase(), updatedAt };
}

/**
 * Create invoice (fields `load_id`, `updated_at` of the load, optional
 * `issued_on` "YYYY-MM-DD", empty for today in the room's zone). Issues the
 * invoice of a delivered load in ready_to_bill and moves the load to billed.
 * Field errors land on `issued_on`.
 */
export async function createInvoice(_prev: AccountingFormState, form: FormData): Promise<AccountingFormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form, "load_id");
  if (!t) return { error: "invalid_input", values };
  const issuedOn = text(form, "issued_on");
  if (issuedOn !== "" && !isCalendarDate(issuedOn)) return { fieldErrors: { issued_on: "invalid_date" }, values };
  const organizationId = s.organization.id;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invoice_create", {
    p_org: organizationId,
    p_load_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_issued_on: issuedOn === "" ? null : issuedOn,
  });
  if (error) return dbFailure(error, values, "create invoice", { issue_date_invalid: "issued_on" });
  const invoiceId = data as string;

  const { data: row } = await supabase
    .from("invoice_list")
    .select("invoice_number, total_cents, issued_on, due_on")
    .eq("organization_id", organizationId)
    .eq("id", invoiceId)
    .maybeSingle();
  const inv = row as { invoice_number: string; total_cents: number; issued_on: string; due_on: string } | null;
  const failed = await audited(organizationId, invoiceId, "create", {
    load_id: t.id,
    invoice_number: inv?.invoice_number ?? null,
    total_cents: inv?.total_cents ?? null,
    issued_on: inv?.issued_on ?? null,
    due_on: inv?.due_on ?? null,
  });
  revalidate();
  return failed ? { error: failed, values, invoiceId } : { invoiceId };
}

/**
 * Mark paid (fields `id` of the invoice, `updated_at` of its load, `paid_on`
 * "YYYY-MM-DD", `amount` in dollars, `payment_method`, optional
 * `payment_reference`). The amount must be the invoice's whole total. Moves the
 * load to paid. Field errors land on `paid_on`, `amount`, `payment_method`,
 * `payment_reference`.
 */
export async function markInvoicePaid(_prev: AccountingFormState, form: FormData): Promise<AccountingFormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form, "id");
  if (!t) return { error: "invalid_input", values };
  const paidOn = text(form, "paid_on");
  const amount = parseDollarsToCents(text(form, "amount"));
  const method = text(form, "payment_method");
  const reference = text(form, "payment_reference");
  const fieldErrors: Record<string, string> = {};
  if (!isCalendarDate(paidOn)) fieldErrors.paid_on = paidOn === "" ? "required" : "invalid_date";
  if (amount === null) fieldErrors.amount = text(form, "amount") === "" ? "required" : "invalid_money";
  if (!isPaymentMethod(method)) fieldErrors.payment_method = method === "" ? "required" : "invalid_choice";
  if (reference.length > MAX_PAYMENT_REFERENCE) fieldErrors.payment_reference = "too_long";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values };
  const organizationId = s.organization.id;

  const head = await invoiceHead(organizationId, t.id);
  if (head === "failed") return { error: "save_failed", values };
  if (!head) return { error: "not_found", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("invoice_mark_paid", {
    p_org: organizationId,
    p_invoice_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_paid_on: paidOn,
    p_amount_cents: amount,
    p_method: method,
    p_reference: reference === "" ? null : reference,
  });
  if (error) return dbFailure(error, values, "mark paid", { paid_date_invalid: "paid_on", amount_mismatch: "amount" });
  const failed = await audited(organizationId, t.id, "mark_paid", {
    load_id: head.load_id,
    invoice_number: head.invoice_number,
    paid_on: paidOn,
    amount_cents: amount,
    payment_method: method as PaymentMethod,
    payment_reference: reference === "" ? null : reference,
  });
  revalidate();
  return failed ? { error: failed, values } : {};
}

/**
 * Void (fields `id` of the invoice, `updated_at` of its load, `reason`, at
 * most 500 characters). Only an issued invoice; the load returns to
 * ready_to_bill. Field errors land on `reason`.
 */
export async function voidInvoice(_prev: AccountingFormState, form: FormData): Promise<AccountingFormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form, "id");
  if (!t) return { error: "invalid_input", values };
  const reason = text(form, "reason");
  if (reason === "") return { fieldErrors: { reason: "reason_required" }, values };
  if (reason.length > MAX_VOID_REASON) return { fieldErrors: { reason: "reason_too_long" }, values };
  const organizationId = s.organization.id;

  const head = await invoiceHead(organizationId, t.id);
  if (head === "failed") return { error: "save_failed", values };
  if (!head) return { error: "not_found", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("invoice_void", { p_org: organizationId, p_invoice_id: t.id, p_expected_updated_at: t.updatedAt, p_reason: reason });
  if (error) return dbFailure(error, values, "void", { reason_required: "reason", reason_too_long: "reason" });
  const failed = await audited(organizationId, t.id, "void", { load_id: head.load_id, invoice_number: head.invoice_number, reason });
  revalidate();
  return failed ? { error: failed, values } : {};
}

/**
 * Mark factored (fields `id`, `updated_at` of its load, `factored_on`,
 * `factor_name`, `fee` and `advance` in dollars). Only an issued invoice; it
 * stays issued (0047).
 */
export async function factorInvoice(_prev: AccountingFormState, form: FormData): Promise<AccountingFormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form, "id");
  if (!t) return { error: "invalid_input", values };
  const on = text(form, "factored_on");
  const name = text(form, "factor_name");
  const fee = parseDollarsToCents(text(form, "fee"));
  const advance = parseDollarsToCents(text(form, "advance"));
  const fieldErrors: Record<string, string> = {};
  if (!isCalendarDate(on)) fieldErrors.factored_on = on === "" ? "required" : "invalid_date";
  if (name === "") fieldErrors.factor_name = "required";
  else if (name.length > MAX_FACTOR_NAME) fieldErrors.factor_name = "too_long";
  if (fee === null || fee < 0) fieldErrors.fee = "invalid_money";
  if (advance === null || advance < 0) fieldErrors.advance = "invalid_money";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors, values };
  const organizationId = s.organization.id;

  const head = await invoiceHead(organizationId, t.id);
  if (head === "failed") return { error: "save_failed", values };
  if (!head) return { error: "not_found", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("invoice_factor", {
    p_org: organizationId,
    p_invoice_id: t.id,
    p_expected_updated_at: t.updatedAt,
    p_on: on,
    p_name: name,
    p_fee_cents: fee,
    p_advance_cents: advance,
  });
  if (error) return dbFailure(error, values, "factor", { factored_date_invalid: "factored_on", factor_amounts_invalid: "fee" });
  const failed = await audited(organizationId, t.id, "factor", {
    load_id: head.load_id,
    invoice_number: head.invoice_number,
    factored_on: on,
    factor_name: name,
    factor_fee_cents: fee,
    factor_advance_cents: advance,
  });
  revalidate();
  return failed ? { error: failed, values } : {};
}

/** Remove the Factored mark (fields `id`, `updated_at` of its load, `reason`); until the invoice is paid. */
export async function unfactorInvoice(_prev: AccountingFormState, form: FormData): Promise<AccountingFormState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const t = target(form, "id");
  if (!t) return { error: "invalid_input", values };
  const reason = text(form, "reason");
  if (reason === "") return { fieldErrors: { reason: "reason_required" }, values };
  if (reason.length > MAX_VOID_REASON) return { fieldErrors: { reason: "reason_too_long" }, values };
  const organizationId = s.organization.id;

  const head = await invoiceHead(organizationId, t.id);
  if (head === "failed") return { error: "save_failed", values };
  if (!head) return { error: "not_found", values };

  const supabase = await createClient();
  const { error } = await supabase.rpc("invoice_unfactor", { p_org: organizationId, p_invoice_id: t.id, p_expected_updated_at: t.updatedAt, p_reason: reason });
  if (error) return dbFailure(error, values, "unfactor", { reason_required: "reason", reason_too_long: "reason" });
  const failed = await audited(organizationId, t.id, "unfactor", { load_id: head.load_id, invoice_number: head.invoice_number, reason });
  revalidate();
  return failed ? { error: failed, values } : {};
}

const SETTINGS_FIELDS = ["carrier_details", "remit_to", "invoice_footer", "default_payment_terms_days", "factor_name", "factor_fee_percent"] as const;

/**
 * Save the room's accounting settings (fields `carrier_details`, `remit_to`,
 * `invoice_footer`, `default_payment_terms_days`, `factor_name`,
 * `factor_fee_percent`, and `updated_at` of the
 * stored row: empty when the form was opened before there was one). A room
 * admin (admin:edit). Someone else's save in between is stale_record.
 */
export async function saveAccountingSettings(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseAccountingSettings(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const v: AccountingSettingsInput = parsed.value;
  const postedVersion = text(form, "updated_at");
  if (postedVersion !== "" && !isIsoInstant(postedVersion)) return { error: "invalid_input", values };
  const organizationId = s.organization.id;

  const supabase = await createClient();
  const { data: stored, error: readError } = await supabase
    .from("accounting_settings")
    .select("id, updated_at, carrier_details, remit_to, invoice_footer, default_payment_terms_days, factor_name, factor_fee_percent")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (readError) {
    console.error("[accounting] settings read failed:", readError.code, readError.message);
    return { error: "save_failed", values };
  }
  const was = stored as ({ id: string; updated_at: string } & AccountingSettingsInput) | null;
  if ((was === null) !== (postedVersion === "") || (was !== null && was.updated_at !== postedVersion)) return { error: "stale_record", values };

  let id: string;
  if (was === null) {
    const { data, error } = await supabase.from("accounting_settings").insert({ organization_id: organizationId, ...v }).select("id").single();
    if (error) {
      if (error.code === "23505") return { error: "stale_record", values };
      if (error.code === "42501") return { error: "forbidden", values };
      console.error("[accounting] settings insert failed:", error.code, error.message);
      return { error: "save_failed", values };
    }
    id = (data as { id: string }).id;
  } else {
    // Optimistic: the row as the form saw it; nothing updated means someone saved in between.
    const { data, error } = await supabase
      .from("accounting_settings")
      .update(v)
      .eq("organization_id", organizationId)
      .eq("id", was.id)
      .eq("updated_at", was.updated_at)
      .select("id");
    if (error) {
      console.error("[accounting] settings update failed:", error.code, error.message);
      return { error: "save_failed", values };
    }
    if ((data ?? []).length !== 1) return { error: "stale_record", values };
    id = was.id;
  }

  // What changed, as the company settings record it (src/lib/actions/organization.ts): the fields before and after.
  const before: Record<string, string | number | null> = {};
  const after: Record<string, string | number | null> = {};
  for (const k of SETTINGS_FIELDS) {
    const from = was === null ? null : was[k];
    if (from !== v[k]) [before[k], after[k]] = [from, v[k]];
  }
  let failed: string | null = null;
  if (Object.keys(after).length > 0) {
    try {
      await recordAuditEvent({ organizationId, entityType: "accounting_settings", entityId: id, action: "update", payload: { before, after } });
    } catch (e) {
      console.error(`[accounting] settings ${id}: saved but not audited:`, e instanceof Error ? e.message : e);
      failed = "audit_failed";
    }
  }
  revalidatePath("/settings/accounting");
  revalidatePath("/accounting");
  return failed ? { error: failed, values } : {};
}

// ── QuickBooks file (migration 0022) ────────────────────────────────────────

/** What marking a downloaded QuickBooks file returns: how many invoices were marked. */
export type QboMarkState = { error?: string; marked?: number; round?: number };

/**
 * Marks the invoices of a QuickBooks file just downloaded (fields
 * `invoice_id`, 1..100 of them, as the route listed them in X-Qbo-Invoice-Ids)
 * as put into a QuickBooks file now. Accounting edit; invoice_mark_qbo_exported
 * checks the room and the right again, and skips an id of another room or of
 * a void invoice. One audit row per invoice marked.
 */
export async function markInvoicesInQboFile(prev: QboMarkState, form: FormData): Promise<QboMarkState> {
  const s = await assertModule("accounting", "edit");
  if (roomChanged(s, form)) return { error: "room_changed", round: (prev.round ?? 0) + 1 };
  const round = (prev.round ?? 0) + 1;
  const posted = form.getAll("invoice_id");
  if (posted.length === 0 || posted.length > QBO_MAX_INVOICES_PER_FILE || !posted.every(isUuid)) return { error: "invalid_input", round };
  const ids = [...new Set(posted.map((v) => (v as string).toLowerCase()))];
  const organizationId = s.organization.id;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invoice_mark_qbo_exported", { p_org: organizationId, p_ids: ids });
  if (error) {
    const code = accountingErrorCode(error);
    if (code === null) console.error("[accounting] QuickBooks mark failed:", error.code, error.message);
    return { error: code ?? "qbo_mark_failed", round };
  }
  const marked = (data ?? []) as { invoice_id: string; number: string; exported_at: string }[];
  let failed: string | null = null;
  for (const m of marked) {
    try {
      await recordAuditEvent({ organizationId, entityType: ENTITY, entityId: m.invoice_id, action: "qbo_exported", payload: { invoice_number: m.number, qbo_exported_at: m.exported_at } });
    } catch (e) {
      console.error(`[accounting] invoice ${m.invoice_id}: marked as exported but not audited:`, e instanceof Error ? e.message : e);
      failed = "audit_failed";
    }
  }
  revalidatePath("/accounting");
  return failed ? { error: failed, marked: marked.length, round } : { marked: marked.length, round };
}

/**
 * Save the room's QuickBooks item names (fields `qbo_item_<kind>`, empty for
 * the default, and `updated_at` of the stored settings row: empty before the
 * first save). A room admin (admin:edit), like the other accounting settings,
 * and audited the same way (accounting_settings update, before and after).
 */
export async function saveQboItemNames(_prev: FormState, form: FormData): Promise<FormState> {
  const s = await assertModule("admin", "edit");
  if (roomChanged(s, form)) return { error: "room_changed" };
  const values = formValues(form);
  const parsed = parseQboItemNames(form);
  if (!parsed.ok) return { fieldErrors: parsed.fieldErrors, values };
  const names = parsed.value;
  const postedVersion = text(form, "updated_at");
  if (postedVersion !== "" && !isIsoInstant(postedVersion)) return { error: "invalid_input", values };
  const organizationId = s.organization.id;

  const supabase = await createClient();
  const { data: stored, error: readError } = await supabase.from("accounting_settings").select("id, updated_at, qbo_item_names").eq("organization_id", organizationId).maybeSingle();
  if (readError) {
    console.error("[accounting] settings read failed:", readError.code, readError.message);
    return { error: "save_failed", values };
  }
  const was = stored as { id: string; updated_at: string; qbo_item_names: Record<string, string> | null } | null;
  if ((was === null) !== (postedVersion === "") || (was !== null && was.updated_at !== postedVersion)) return { error: "stale_record", values };

  let id: string;
  if (was === null) {
    const { data, error } = await supabase.from("accounting_settings").insert({ organization_id: organizationId, qbo_item_names: names }).select("id").single();
    if (error) {
      if (error.code === "23505") return { error: "stale_record", values };
      if (error.code === "42501") return { error: "forbidden", values };
      console.error("[accounting] settings insert failed:", error.code, error.message);
      return { error: "save_failed", values };
    }
    id = (data as { id: string }).id;
  } else {
    const { data, error } = await supabase
      .from("accounting_settings")
      .update({ qbo_item_names: names })
      .eq("organization_id", organizationId)
      .eq("id", was.id)
      .eq("updated_at", was.updated_at)
      .select("id");
    if (error) {
      console.error("[accounting] settings update failed:", error.code, error.message);
      return { error: "save_failed", values };
    }
    if ((data ?? []).length !== 1) return { error: "stale_record", values };
    id = was.id;
  }

  const before: Record<string, string | null> = {};
  const after: Record<string, string | null> = {};
  for (const k of QBO_LINE_KINDS) {
    const from = was?.qbo_item_names?.[k] ?? null;
    const to = names[k] ?? null;
    if (from !== to) [before[`qbo_item_${k}`], after[`qbo_item_${k}`]] = [from, to];
  }
  let failed: string | null = null;
  if (Object.keys(after).length > 0) {
    try {
      await recordAuditEvent({ organizationId, entityType: "accounting_settings", entityId: id, action: "update", payload: { before, after } });
    } catch (e) {
      console.error(`[accounting] settings ${id}: saved but not audited:`, e instanceof Error ? e.message : e);
      failed = "audit_failed";
    }
  }
  revalidatePath("/settings/accounting");
  revalidatePath("/accounting");
  return failed ? { error: failed, values } : {};
}
