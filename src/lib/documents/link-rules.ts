// When a driver upload link works (Phase 4): the rule of
// upload_link_resolve / upload_link_add_document and upload_link_issue
// (migration 0008, section 10), for the card's link line and the tests. The
// database decides; this mirrors it. Pure.
import type { BillingStatus, Load, LoadUploadLink } from "@/types/database";

export const LINK_TTL_DAYS = 14;
export const LINK_MAX_FILES = 30;

/** Billing statuses under which a load still takes driver uploads. */
export const LINK_OPEN_BILLING_STATUSES = ["not_ready", "missing_paperwork", "ready_to_bill"] as const satisfies readonly BillingStatus[];

/** What a client may select of load_upload_links: every column but token_hash (no grant; `*` is refused). */
export const UPLOAD_LINK_COLUMNS = [
  "id",
  "organization_id",
  "load_id",
  "expires_at",
  "revoked_at",
  "uploads_count",
  "created_by",
  "archived_at",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof LoadUploadLink)[];

const DAY_MS = 24 * 60 * 60 * 1000;

/** The expiry of a link issued at `issuedAt` (14 days of 24 hours, as interval '14 days' on a timestamptz). */
export function linkExpiresAt(issuedAt: Date): Date {
  return new Date(issuedAt.getTime() + LINK_TTL_DAYS * DAY_MS);
}

type LinkFacts = Pick<LoadUploadLink, "expires_at" | "revoked_at" | "archived_at" | "uploads_count">;
type LoadFacts = Pick<Load, "status" | "billing_status" | "archived_at">;

export type LinkUsability = { usable: true; left: number } | { usable: false; reason: "load_closed" | "revoked" | "expired" | "full" };

const loadOpen = (load: LoadFacts) =>
  load.archived_at === null && load.status !== "cancelled" && (LINK_OPEN_BILLING_STATUSES as readonly string[]).includes(load.billing_status);

/**
 * Whether the link takes another file at `now`. The page and the routes say
 * one sentence for every refusal; the reason is for the card and the logs.
 * (The room being archived is checked by the database only.)
 */
export function linkUsability(link: LinkFacts, load: LoadFacts, now: Date): LinkUsability {
  if (!loadOpen(load)) return { usable: false, reason: "load_closed" };
  if (link.revoked_at !== null || link.archived_at !== null) return { usable: false, reason: "revoked" };
  if (Date.parse(link.expires_at) <= now.getTime()) return { usable: false, reason: "expired" };
  if (link.uploads_count >= LINK_MAX_FILES) return { usable: false, reason: "full" };
  return { usable: true, left: LINK_MAX_FILES - link.uploads_count };
}

/** Why upload_link_issue would refuse this load (its codes), or null. */
export function linkIssueProblem(load: LoadFacts): "not_found" | "load_cancelled" | "billing_started" | null {
  if (load.archived_at !== null) return "not_found";
  if (load.status === "cancelled") return "load_cancelled";
  if (!(LINK_OPEN_BILLING_STATUSES as readonly string[]).includes(load.billing_status)) return "billing_started";
  return null;
}
