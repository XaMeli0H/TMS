import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/guards";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * recordAuditEvent for the platform's room actions (src/lib/actions/platform-rooms.ts).
 *
 * The same row as recordAuditEvent (src/lib/audit/log.ts) writes, with the
 * acting platform admin as actor_id, but written with the service client: the
 * client-side insert policy admits only rooms in member_org_ids(), which leaves
 * out archived rooms, so archiving a room (and editing an archived one) could
 * never be recorded through it. actor_id comes from requirePlatform()'s session
 * here, never from the caller. Failure is not swallowed: ActionError("audit_failed").
 */
export async function recordPlatformAuditEvent(e: {
  organizationId: string;
  entityType: string;
  entityId: string;
  action: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  const s = await requirePlatform();
  const { error } = await createAdminClient().from("audit_log").insert({
    organization_id: e.organizationId,
    entity_type: e.entityType,
    entity_id: e.entityId,
    action: e.action,
    actor_id: s.userId,
    payload: e.payload ?? {},
  });
  if (error) {
    console.error("[audit] platform insert failed", { entityType: e.entityType, entityId: e.entityId, action: e.action, error: error.message });
    throw new ActionError("audit_failed");
  }
}

/**
 * What only platform admins may read about a room (migration 0029,
 * platform_audit_log): a takeover's detail (credentials voided, other rooms).
 * The room's own audit_log, which its admins read, gets the ordinary row
 * (inviteAuditPayload) instead. The actor comes from requirePlatform()'s
 * session. Failure is not swallowed: ActionError("audit_failed").
 */
export async function recordPlatformOnlyAuditEvent(e: {
  organizationId: string;
  entityType: string;
  entityId: string | null;
  action: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  const s = await requirePlatform();
  const { error } = await createAdminClient().from("platform_audit_log").insert({
    organization_id: e.organizationId,
    entity_type: e.entityType,
    entity_id: e.entityId,
    action: e.action,
    actor_id: s.userId,
    payload: e.payload ?? {},
  });
  if (error) {
    console.error("[audit] platform-only insert failed", { entityType: e.entityType, entityId: e.entityId, action: e.action, error: error.message });
    throw new ActionError("audit_failed");
  }
}
