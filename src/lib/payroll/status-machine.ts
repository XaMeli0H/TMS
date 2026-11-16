// Where a settlement is (Phase 10): draft → approved → paid, and void from
// any state but void. A draft's lines may be rebuilt and its one-off lines
// added or removed; nothing else changes a settlement's lines. Pure: "today"
// is always an argument (todayIn of the room). The database functions
// settlement_approve, settlement_mark_paid, settlement_mark_sent and
// settlement_void (migration 0015) check the same in the same order;
// scripts/qa-payroll-parity.ts compares them. Change both together.
import type { SettlementStatus } from "@/types/database";
import { isDriverPaymentMethod, MAX_PAYMENT_REFERENCE, MAX_VOID_NOTE } from "./model";

/** What the rule reads of a settlement. Days are YYYY-MM-DD. */
export interface MachineSettlement {
  status: SettlementStatus;
  week_end: string;
  sent_at: string | null;
  paid_on: string | null;
}

export type ApproveCode = "not_draft" | "week_not_ended";
export type PaidCode = "not_approved" | "paid_date_invalid" | "invalid_choice" | "invalid_input";
export type SentCode = "not_approved" | "already_sent";
export type VoidCode = "cannot_void" | "note_required" | "note_too_long";
type Result<C> = { ok: true; settlement: MachineSettlement } | { ok: false; code: C };

const chars = (s: string) => [...s].length;
const trimmed = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t === "" ? null : t;
};

/** A draft's lines may be rebuilt, and one-off lines added or removed. */
export const isEditable = (status: SettlementStatus): boolean => status === "draft";
/** Void is offered from every state but void. */
export const canVoid = (status: SettlementStatus): boolean => status !== "void";
/** Mark sent is offered once approved (or paid) and not sent yet. */
export const canMarkSent = (s: { status: SettlementStatus; sent_at: string | null }): boolean => (s.status === "approved" || s.status === "paid") && s.sent_at === null;

/** draft → approved once the week has ended (its Monday is before `today`). */
export function approve(s: MachineSettlement, today: string): Result<ApproveCode> {
  if (s.status !== "draft") return { ok: false, code: "not_draft" };
  if (s.week_end >= today) return { ok: false, code: "week_not_ended" };
  return { ok: true, settlement: { ...s, status: "approved" } };
}

/** approved → paid: a day after the week's Monday and not after `today`, a method of the list, a reference of at most 100 characters. */
export function markPaid(s: MachineSettlement, input: { paid_on: string | null; method: string | null; reference?: string | null }, today: string): Result<PaidCode> {
  if (s.status !== "approved") return { ok: false, code: "not_approved" };
  if (input.paid_on === null || input.paid_on > today || input.paid_on <= s.week_end) return { ok: false, code: "paid_date_invalid" };
  if (!isDriverPaymentMethod(input.method)) return { ok: false, code: "invalid_choice" };
  const ref = trimmed(input.reference);
  if (ref !== null && chars(ref) > MAX_PAYMENT_REFERENCE) return { ok: false, code: "invalid_input" };
  return { ok: true, settlement: { ...s, status: "paid", paid_on: input.paid_on } };
}

/** The sheet was sent to the driver: approved or paid, once. */
export function markSent(s: MachineSettlement, at: string): Result<SentCode> {
  if (s.status !== "approved" && s.status !== "paid") return { ok: false, code: "not_approved" };
  if (s.sent_at !== null) return { ok: false, code: "already_sent" };
  return { ok: true, settlement: { ...s, sent_at: at } };
}

/** Void with a note: cannot_void when void already, then note_required (blank), note_too_long (over 500). */
export function voidSettlement(s: MachineSettlement, note: string | null | undefined): Result<VoidCode> {
  if (!canVoid(s.status)) return { ok: false, code: "cannot_void" };
  const n = trimmed(note);
  if (n === null) return { ok: false, code: "note_required" };
  if (chars(n) > MAX_VOID_NOTE) return { ok: false, code: "note_too_long" };
  return { ok: true, settlement: { ...s, status: "void" } };
}
