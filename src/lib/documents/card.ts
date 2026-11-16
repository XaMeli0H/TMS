// What the load card's Documents section offers on each document, and the
// card's POD line (Phase 4, "Что строим" items 1 and 4). The rules mirror
// document_review and document_archive (migration 0008, section 10), so a
// button is shown only when the database would take it. Pure.
import type { StatusOption } from "@/lib/masterdata/list";
import type { BillingStatus, Load, LoadDocument, LoadDocumentReviewStatus, LoadStatus, LoadUploadLink } from "@/types/database";
import { REVIEW_STATUS_LABELS } from "./kinds";
import { linkIssueProblem, linkUsability } from "./link-rules";
import { podState } from "./pod";

/** The review status as the card's status dot shows it. */
export const REVIEW_STATUS_OPTIONS: readonly StatusOption<LoadDocumentReviewStatus>[] = [
  { value: "pending", label: REVIEW_STATUS_LABELS.pending, tone: "warn" },
  { value: "accepted", label: REVIEW_STATUS_LABELS.accepted, tone: "ok" },
  { value: "rejected", label: REVIEW_STATUS_LABELS.rejected, tone: "bad" },
];

/** Billing statuses after which the documents stand as the invoice saw them (billing_started). */
const BILLED: readonly BillingStatus[] = ["billed", "paid"];

/**
 * True when the documents of a load with this billing status can no longer be
 * accepted or rejected (document_review: billing_started). A pending upload of
 * such a load stays pending; it can only be removed on the load card.
 */
export function reviewClosed(load: { billing_status: BillingStatus }): boolean {
  return BILLED.includes(load.billing_status);
}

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

// ── Phase 4 Task 5: the driver upload link on the card ──

export type DriverLinkState =
  | { state: "none" }
  | { state: "active"; expiresAt: string; files: number }
  | { state: "inactive"; reason: "expired" | "full" | "load_closed"; expiresAt: string; files: number };

/**
 * The card's line about the load's driver link: `link` is its unrevoked link
 * (or null), read without token_hash. Active while linkUsability says so;
 * otherwise why it no longer takes files. A revoked link is no link.
 */
export function driverLinkState(link: Pick<LoadUploadLink, "expires_at" | "revoked_at" | "archived_at" | "uploads_count"> | null, load: Pick<Load, "status" | "billing_status" | "archived_at">, now: Date): DriverLinkState {
  if (!link || link.revoked_at !== null || link.archived_at !== null) return { state: "none" };
  const u = linkUsability(link, load, now);
  if (u.usable) return { state: "active", expiresAt: link.expires_at, files: link.uploads_count };
  return { state: "inactive", reason: u.reason === "revoked" ? "load_closed" : u.reason, expiresAt: link.expires_at, files: link.uploads_count };
}

/** What the card offers about the link (loads edit only): a new link while the load takes uploads, Revoke while an unrevoked link exists. */
export function driverLinkOffers(state: DriverLinkState, load: Pick<Load, "status" | "billing_status" | "archived_at">, canEdit: boolean): { issue: boolean; revoke: boolean } {
  return { issue: canEdit && linkIssueProblem(load) === null, revoke: canEdit && state.state !== "none" };
}

/** "No files yet", "1 file", "3 files". */
export function filesCount(n: number): string {
  return n === 0 ? "No files yet" : n === 1 ? "1 file" : `${n} files`;
}
