// The papers an invoice needs (company rules, 2026-11-16): a rate
// confirmation, a BOL and a POD on the load. invoice_create refuses a load
// without one of them (migration 0010, invoice_papers_missing: the first
// missing as rate_confirmation_missing, bol_missing or pod_missing; no
// override). A paper counts by the rule of pod_state (src/lib/documents/pod.ts):
// a live (not archived) file that is accepted or still pending; a rejected or
// archived one does not. A revised rate confirmation counts as the rate
// confirmation (0048). Pure.
import type { LoadDocumentKind, LoadDocumentReviewStatus } from "@/types/database";

/** The papers in the order the database checks them. */
export const INVOICE_PAPERS = ["rate_confirmation", "bol", "pod"] as const satisfies readonly LoadDocumentKind[];
export type InvoicePaper = (typeof INVOICE_PAPERS)[number];

/** A TONU invoice (a cancelled load, 0047) needs only the rate confirmation. */
export const TONU_PAPERS: readonly InvoicePaper[] = ["rate_confirmation"];

/** The words of each paper in a sentence. */
export const PAPER_WORDS: Record<InvoicePaper, string> = {
  rate_confirmation: "rate confirmation",
  bol: "BOL",
  pod: "POD",
};

/** The error code invoice_create raises for a missing paper. */
export function paperMissingCode(p: InvoicePaper): `${InvoicePaper}_missing` {
  return `${p}_missing`;
}

/** The papers of `papers` missing from a load's documents, in INVOICE_PAPERS order (the database's rule). */
export function papersMissing(docs: readonly { kind: string; review_status: LoadDocumentReviewStatus; archived_at: string | null }[], papers: readonly InvoicePaper[] = INVOICE_PAPERS): InvoicePaper[] {
  return papers.filter((k) => !docs.some((d) => (d.kind === k || (k === "rate_confirmation" && d.kind === "revised_rate_confirmation")) && d.archived_at === null && (d.review_status === "accepted" || d.review_status === "pending")));
}

/** accounting_ready_list.documents_missing read defensively: the known papers, in their order; [] for anything else. */
export function missingFromRow(raw: unknown): InvoicePaper[] {
  if (!Array.isArray(raw)) return [];
  return INVOICE_PAPERS.filter((k) => raw.includes(k));
}

/** "Add the BOL and POD before invoicing.": the missing papers in one sentence; null for none. */
export function papersMissingText(missing: readonly InvoicePaper[]): string | null {
  if (missing.length === 0) return null;
  const words = missing.map((p) => PAPER_WORDS[p]);
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return `Add the ${list} before invoicing.`;
}
