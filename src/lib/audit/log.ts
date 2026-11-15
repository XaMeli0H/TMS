import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * Appends one row to audit_log as the current user (spec 5.10). Every server
 * action that changes data calls it after the change succeeded.
 *
 * Failure is not swallowed: an unaudited change is a defect, not a nuisance.
 * The cause is logged on the server and the caller gets ActionError("audit_failed").
 *
 * Clients cannot insert into audit_log: the row goes through the database
 * function record_audit_event (migration 0001), which takes the actor from the
 * session (never from here), refuses an entity type it does not know, and asks
 * for the right that entity needs in that room (audit_required_rights: the
 * module edit right of the action that records it; a load's billing status
 * accounting edit). A new entity type must be added there
 * (src/lib/audit/mapping.test.ts fails until it is).
 */
export async function recordAuditEvent(e: {
  organizationId: string;
  entityType: string;
  entityId: string;
  action: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  const session = await getSessionContext();
  if (!session) throw new ActionError("unauthenticated");
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_audit_event", {
    p_org: e.organizationId,
    p_entity_type: e.entityType,
    p_entity_id: e.entityId,
    p_action: e.action,
    p_payload: e.payload ?? {},
  });
  if (error) {
    console.error("[audit] insert failed", { entityType: e.entityType, entityId: e.entityId, action: e.action, error: error.message });
    throw new ActionError("audit_failed");
  }
}
