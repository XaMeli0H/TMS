// Who may open the Unconfirmed uploads queue (/loads/documents) and see its
// menu item. Pure: the page guard and the sidebar read the same rule.
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { SessionContext } from "@/lib/auth/session";

/**
 * Loads view, and either accounting view (the reviewers and their viewers,
 * Phase 4) or loads edit: dispatchers read the queue too (decision 14,
 * 2026-11-17), without Accept or Reject — those stay accounting edit
 * (documentOffers, document_review). A member who may only view loads does
 * not get the page. The rows come from load_document_list, which needs loads
 * view only (migration 0008): nothing in the database changes.
 */
export function canSeeDocumentQueue(s: SessionContext): boolean {
  return hasModuleAccess(s, "loads", "view") && (hasModuleAccess(s, "accounting", "view") || hasModuleAccess(s, "loads", "edit"));
}
