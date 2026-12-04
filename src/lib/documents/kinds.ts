// Document kinds, review states and sources with their English labels
// (Phase 4). The values are those of load_documents' checks (migrations 0008 and 0048).
// Pure: importable from client components.
import type { LoadDocumentKind, LoadDocumentReviewStatus, LoadDocumentSource } from "@/types/database";

/** Every kind, in the office upload menu's order. */
export const DOCUMENT_KINDS = ["rate_confirmation", "revised_rate_confirmation", "bol", "pod", "lumper_receipt", "permit", "other"] as const satisfies readonly LoadDocumentKind[];

/** What a driver may pick on the upload link page (upload_link_add_document refuses the rest). */
export const DRIVER_DOCUMENT_KINDS = ["bol", "pod", "lumper_receipt", "permit", "other"] as const satisfies readonly LoadDocumentKind[];

export const KIND_LABELS: Record<LoadDocumentKind, string> = {
  rate_confirmation: "Rate confirmation",
  revised_rate_confirmation: "Revised rate confirmation",
  bol: "BOL",
  pod: "POD",
  lumper_receipt: "Lumper receipt",
  permit: "Permit",
  other: "Other",
};

export const REVIEW_STATUS_LABELS: Record<LoadDocumentReviewStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  rejected: "Rejected",
};

export const SOURCE_LABELS: Record<LoadDocumentSource, string> = {
  office: "Office",
  driver_link: "Driver link",
};

export function kindLabel(kind: LoadDocumentKind): string {
  return KIND_LABELS[kind];
}

export function isDocumentKind(v: unknown): v is LoadDocumentKind {
  return typeof v === "string" && (DOCUMENT_KINDS as readonly string[]).includes(v);
}

export function isDriverDocumentKind(v: unknown): v is (typeof DRIVER_DOCUMENT_KINDS)[number] {
  return typeof v === "string" && (DRIVER_DOCUMENT_KINDS as readonly string[]).includes(v);
}
