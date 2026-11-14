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
 * The insert does not chain `.select()`: only room admins may read audit rows,
 * so a returning insert would fail for everyone else. RLS also requires
 * `actor_id` to be the caller and the room to be one the caller is in.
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
  const { error } = await supabase.from("audit_log").insert({
    organization_id: e.organizationId,
    entity_type: e.entityType,
    entity_id: e.entityId,
    action: e.action,
    actor_id: session.userId,
    payload: e.payload ?? {},
  });
  if (error) {
    console.error("[audit] insert failed", { entityType: e.entityType, entityId: e.entityId, action: e.action, error: error.message });
    throw new ActionError("audit_failed");
  }
}
