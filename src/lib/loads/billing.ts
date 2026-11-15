// The billing status of a load (spec 5.6): independent of where the load is,
// and changed only after it is delivered. The database function
// set_load_billing_status() applies the same rule (migration 0008), and
// scripts/qa-loads-parity.ts compares the two: change both together.
import type { BillingStatus, LoadStatus, PodState } from "@/types/database";

//
// The moves a person makes by hand. Corrections backwards (owner-level
// ruling, Task 2 review P4) let accounting reset a billing status so that a
// load can be stepped back or its money changed; each way back needs a note.
// Billed and paid are not here (Phase 5): only an invoice reaches them
// (invoice_create: ready_to_bill → billed; invoice_mark_paid: billed → paid),
// and only voiding the invoice leaves billed (invoice_void: billed →
// ready_to_bill). Paid is terminal.
export const BILLING_TRANSITIONS: Record<BillingStatus, readonly BillingStatus[]> = {
  not_ready: ["missing_paperwork", "ready_to_bill"],
  missing_paperwork: ["ready_to_bill", "not_ready"],
  ready_to_bill: ["missing_paperwork", "not_ready"],
  billed: [],
  paid: [],
};

/** The billing statuses only an invoice sets or leaves. */
export const INVOICE_BILLING: readonly BillingStatus[] = ["billed", "paid"];

/** The corrections backwards; each needs a non-blank note. */
export const BILLING_RESETS: readonly (readonly [BillingStatus, BillingStatus])[] = [
  ["missing_paperwork", "not_ready"],
  ["ready_to_bill", "not_ready"],
];

/** Whether moving from `from` to `to` is a correction backwards that needs a note. */
export function billingNoteRequired(from: BillingStatus, to: BillingStatus): boolean {
  return BILLING_RESETS.some(([f, t]) => f === from && t === to);
}

/**
 * Whether billing that has started can still be undone by accounting: billed
 * by voiding the invoice; paid never.
 */
export function billingResettable(b: BillingStatus): boolean {
  return b !== "paid";
}

export type BillingRefusal = "not_delivered" | "invoice_required" | "invalid_transition" | "pod_required" | "note_required";

/**
 * Whether `l` may move to billing status `to` by hand, checked in this order:
 *  - only a delivered load (not_delivered);
 *  - never into or out of billed or paid: that is the invoice's (invoice_required);
 *  - only along BILLING_TRANSITIONS (invalid_transition; staying put, or an
 *    unknown status, is not a move);
 *  - to ready_to_bill only with an accepted POD (`pod_state` of load_list),
 *    unless `podOverride` (pod_required);
 *  - a correction backwards, or a POD override actually used, only with a
 *    non-blank `note` (note_required).
 */
export function canChangeBilling(
  l: { status: LoadStatus; billing_status: BillingStatus; pod_state: PodState },
  to: string,
  note?: string | null,
  podOverride = false,
): { ok: true } | { ok: false; code: BillingRefusal } {
  if (l.status !== "delivered") return { ok: false, code: "not_delivered" };
  if (INVOICE_BILLING.includes(l.billing_status) || (INVOICE_BILLING as readonly string[]).includes(to)) return { ok: false, code: "invoice_required" };
  if (!(BILLING_TRANSITIONS[l.billing_status] as readonly string[]).includes(to)) return { ok: false, code: "invalid_transition" };
  const podMissing = to === "ready_to_bill" && l.pod_state !== "accepted";
  if (podMissing && !podOverride) return { ok: false, code: "pod_required" };
  if ((billingNoteRequired(l.billing_status, to as BillingStatus) || podMissing) && (note ?? "").trim() === "") return { ok: false, code: "note_required" };
  return { ok: true };
}
