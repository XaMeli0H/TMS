import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ModuleAccess } from "@/lib/rights/modules";
import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  invitationByLink,
  issueInvitationLink,
  listInvitations,
  liveOwnerCount,
  updateInvitation,
  type InvitationByLink,
  type InvitationRow,
  type JoinResult,
} from "./invitation-core";

// Server entry points of room invitations (migration 0026); the flow itself is
// invitation-core.ts, on the service client created here. The room actions
// (src/lib/actions/team.ts, platform-links.ts) call these after their guard,
// with the room from the session (or the platform admin's named room); the
// person's actions (src/lib/actions/invitations.ts) with the verified
// session's user id. Nothing here takes a room or a user from a form.

export type { InvitationByLink, InvitationRow, JoinResult } from "./invitation-core";

/** One un-accepted invitation of the room, by id; null when the id is not one. */
export async function roomInvitation(organizationId: string, id: string): Promise<InvitationRow | null> {
  return getInvitation(createAdminClient(), organizationId, id);
}

/** The room's un-accepted invitations, for the team screen (merged with the members there). */
export async function roomInvitations(organizationId: string): Promise<InvitationRow[]> {
  return listInvitations(createAdminClient(), organizationId);
}

/** Live owners of the room, owner invitations not yet accepted included (the last-owner rule). */
export async function roomLiveOwners(organizationId: string): Promise<number> {
  return liveOwnerCount(createAdminClient(), organizationId);
}

/** The full new state of an invitation, written only if it still has `expectedUpdatedAt`. */
export async function changeRoomInvitation(input: {
  organizationId: string;
  id: string;
  expectedUpdatedAt: string;
  actorId: string;
  next: { is_owner: boolean; is_active: boolean; title: string | null; module_access: ModuleAccess };
}): Promise<{ linkVoided: boolean }> {
  return updateInvitation(createAdminClient(), input);
}

/** A new link for an invitation; `delivered` false when nothing may be sent (the caller answers the same). */
export async function reissueRoomInvitation(input: { organizationId: string; id: string }): Promise<{ url: string; delivered: boolean }> {
  return issueInvitationLink(createAdminClient(), input);
}

/** The acceptance page's read: changes nothing. */
export async function invitationForLink(token: string): Promise<InvitationByLink | null> {
  return invitationByLink(createAdminClient(), token);
}

/** Join, as the session's own user. */
export async function joinWithInvitation(token: string, userId: string): Promise<JoinResult> {
  return acceptInvitation(createAdminClient(), token, userId);
}

/** Decline, as the session's own user. */
export async function declineWithInvitation(token: string, userId: string): Promise<"declined" | "wrong_account" | "invalid" | "expired"> {
  return declineInvitation(createAdminClient(), token, userId);
}
