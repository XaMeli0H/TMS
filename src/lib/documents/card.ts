// What the load card's Documents section offers on each document, and the
// card's POD line (Phase 4, "Что строим" items 1 and 4). The rules mirror
// document_review and document_archive (migration 0008, section 10), so a
// button is shown only when the database would take it. Pure.
import type { StatusOption } from "@/lib/masterdata/list";
import type { BillingStatus, LoadDocument, LoadDocumentReviewStatus, LoadStatus } from "@/types/database";
import { REVIEW_STATUS_LABELS } from "./kinds";
import { podState } from "./pod";

/** The review status as the card's status dot shows it. */
export const REVIEW_STATUS_OPTIONS: readonly StatusOption<LoadDocumentReviewStatus>[] = [
  { value: "pending", label: REVIEW_STATUS_LABELS.pending, tone: "warn" },
  { value: "accepted", label: REVIEW_STATUS_LABELS.accepted, tone: "ok" },
  { value: "rejected", label: REVIEW_STATUS_LABELS.rejected, tone: "bad" },
];

/** Billing statuses after which the documents stand as the invoice saw them (billing_started). */
const BILLED: readonly BillingStatus[] = ["billed", "paid"];

export type DocumentOffers = { accept: boolean; reject: boolean; remove: boolean };

/**
 * `can.edit`: loads edit (upload, Remove); `can.review`: accounting edit
 * (Accept, Reject). A decision may be corrected (accepted ↔ rejected) until
 * the load is billed; an accepted document of a billed or paid load stays.
 */
export function documentOffers(doc: Pick<LoadDocument, "review_status">, load: { billing_status: BillingStatus }, can: { edit: boolean; review: boolean }): DocumentOffers {
  const billed = BILLED.includes(load.billing_status);
  return {
    accept: can.review && !billed && doc.review_status !== "accepted",
    reject: can.review && !billed && doc.review_status !== "rejected",
    remove: can.edit && !(billed && doc.review_status === "accepted"),
  };
}

/** The card's line under Documents: a delivered load without an accepted POD says so; null otherwise. */
export function podLine(load: { status: LoadStatus }, docs: readonly Pick<LoadDocument, "kind" | "review_status" | "archived_at">[]): string | null {
  return load.status === "delivered" && podState(docs) !== "accepted" ? "No accepted POD yet" : null;
}
