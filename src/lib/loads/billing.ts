// The billing status of a load (spec 5.6): independent of where the load is,
// and changed only after it is delivered. The database function
// set_load_billing_status() applies the same table.
import type { BillingStatus, LoadStatus } from "@/types/database";

//
// Corrections backwards (owner-level ruling, Task 2 review P4): accounting can
// reset a billing status so that a load can be stepped back or its money
// changed; each way back needs a note. Paid is terminal.
export const BILLING_TRANSITIONS: Record<BillingStatus, readonly BillingStatus[]> = {
  not_ready: ["missing_paperwork", "ready_to_bill"],
  missing_paperwork: ["ready_to_bill", "not_ready"],
  ready_to_bill: ["missing_paperwork", "billed", "not_ready"],
  billed: ["paid", "ready_to_bill"],
  paid: [],
};

/** The corrections backwards; each needs a non-blank note. */
export const BILLING_RESETS: readonly (readonly [BillingStatus, BillingStatus])[] = [
  ["missing_paperwork", "not_ready"],
  ["ready_to_bill", "not_ready"],
  ["billed", "ready_to_bill"],
];

/** Whether moving from `from` to `to` is a correction backwards that needs a note. */
export function billingNoteRequired(from: BillingStatus, to: BillingStatus): boolean {
  return BILLING_RESETS.some(([f, t]) => f === from && t === to);
}

/**
 * Whether `l` may move to billing status `to`: only a delivered load
 * (not_delivered), only along BILLING_TRANSITIONS (invalid_transition; staying
 * put is not a change), and a correction backwards only with a non-blank
 * `note` (note_required). Checked in that order.
 */
export function canChangeBilling(
  l: { status: LoadStatus; billing_status: BillingStatus },
  to: BillingStatus,
  note?: string | null,
): { ok: true } | { ok: false; code: "not_delivered" | "invalid_transition" | "note_required" } {
  if (l.status !== "delivered") return { ok: false, code: "not_delivered" };
  if (!BILLING_TRANSITIONS[l.billing_status].includes(to)) return { ok: false, code: "invalid_transition" };
  if (billingNoteRequired(l.billing_status, to) && (note ?? "").trim() === "") return { ok: false, code: "note_required" };
  return { ok: true };
}
