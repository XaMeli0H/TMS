// Pending charges (0047): money a broker has not agreed to yet, kept apart from
// the approved charges (load_charges). Pure.
import { CHARGE_KINDS } from "@/lib/loads/model";
import type { LoadPendingCharge, LoadStatus, PendingChargeKind } from "@/types/database";

/** The kinds that may wait for approval: every charge but linehaul and fuel surcharge (pending_charge_add). */
export const PENDING_KINDS = CHARGE_KINDS.filter(
  (k): k is Extract<(typeof CHARGE_KINDS)[number], { value: PendingChargeKind }> => k.value !== "linehaul" && k.value !== "fuel_surcharge",
);

/** pending_charge_add's largest amount. */
export const MAX_PENDING_CENTS = 100_000_000;

/** A cancelled load takes TONU only. */
export const pendingKindsFor = (status: LoadStatus) => (status === "cancelled" ? PENDING_KINDS.filter((k) => k.value === "tonu") : PENDING_KINDS);

/** Whether a row may be approved on a load in `status` (the database refuses the rest too). */
export const canApprovePending = (status: LoadStatus, kind: PendingChargeKind) => status !== "cancelled" || kind === "tonu";

export const pendingTotalCents = (rows: readonly Pick<LoadPendingCharge, "amount_cents">[]) => rows.reduce((sum, r) => sum + r.amount_cents, 0);
