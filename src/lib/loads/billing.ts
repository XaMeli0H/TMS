// The billing status of a load (spec 5.6): independent of where the load is,
// and changed only after it is delivered. The database function
// set_load_billing_status() applies the same table.
import type { BillingStatus, LoadStatus } from "@/types/database";

export const BILLING_TRANSITIONS: Record<BillingStatus, readonly BillingStatus[]> = {
  not_ready: ["missing_paperwork", "ready_to_bill"],
  missing_paperwork: ["ready_to_bill"],
  ready_to_bill: ["missing_paperwork", "billed"],
  billed: ["paid"],
  paid: [],
};

/** Whether `l` may move to billing status `to`: only a delivered load, only along BILLING_TRANSITIONS (staying put is not a change). */
export function canChangeBilling(
  l: { status: LoadStatus; billing_status: BillingStatus },
  to: BillingStatus,
): { ok: true } | { ok: false; code: "not_delivered" | "invalid_transition" } {
  if (l.status !== "delivered") return { ok: false, code: "not_delivered" };
  return BILLING_TRANSITIONS[l.billing_status].includes(to) ? { ok: true } : { ok: false, code: "invalid_transition" };
}
