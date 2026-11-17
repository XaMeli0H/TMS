import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ModuleAccess } from "@/lib/rights/modules";
import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  linkGrantHolds,
  touchInvitation,
  invitationByLink,
  issueInvitationLink,
  listInvitations,
  liveOwnerCount,
  realOwnerCount,
  updateInvitation,
  recordDelivery,
  roomDeliveries,
  type Delivery,
  type DeliveryTarget,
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

export type { Delivery, DeliveryTarget, InvitationByLink, InvitationRow, JoinResult } from "./invitation-core";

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

/** Real owners of the room: active owner members only (0029; the last-owner rule for a member's change). */
export async function roomRealOwners(organizationId: string): Promise<number> {
  return realOwnerCount(createAdminClient(), organizationId);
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

/** Stores what really became of a link's email (platform admins only). Never throws. */
export async function recordLinkDelivery(input: { organizationId: string; target: DeliveryTarget; state: import("@/lib/team/invitation-policy").DeliveryState | null; error?: string }): Promise<void> {
  if (!input.state) return;
  try {
    await recordDelivery(createAdminClient(), { organizationId: input.organizationId, target: input.target, state: input.state, error: input.error });
  } catch (e) {
    console.error("[invitations] delivery record failed:", e instanceof Error ? e.name : "unknown");
  }
}

/** The room's stored delivery outcomes, for a platform admin's team screen only. */
export async function roomLinkDeliveries(organizationId: string): Promise<{ invitations: Map<string, Delivery>; claims: Map<string, Delivery> }> {
  return roomDeliveries(createAdminClient(), organizationId);
}

let warnedEmailUnset = false;

/**
 * Email-unset mode hands every link to the inviter, so it cannot hide from a
 * room admin whether an address had an account (docs/deployment.md, 3b). It
 * is for one company at most: once per process, a code-only warning when a
 * second live room exists. Never throws.
 */
/**
 * Live (not archived) rooms on the platform: whether a room admin may be shown
 * a link while email is not set up (linksNeedEmail, 0029 review C1). Throws
 * ActionError("invite_failed") when it cannot be read: the refusal must not
 * fail open.
 */
export async function liveRoomCount(): Promise<number> {
  const { count, error } = await createAdminClient().from("organizations").select("id", { count: "exact", head: true }).is("archived_at", null);
  if (error || count === null) {
    console.error("[invites] live room count failed:", error?.message ?? "no count");
    throw new ActionError("invite_failed");
  }
  return count;
}

export async function warnIfEmailUnsetWithManyRooms(emailReady: boolean): Promise<void> {
  if (emailReady || warnedEmailUnset) return;
  try {
    const { count, error } = await createAdminClient().from("organizations").select("id", { count: "exact", head: true }).is("archived_at", null);
    if (error || count === null) return;
    if (count > 1) {
      warnedEmailUnset = true;
      console.warn("[invites] email_unset_multi_room");
    }
  } catch {
    // A warning only.
  }
}

/** The room asks for a link for a pending row: stamped before anything else, the same for every row. */
export async function touchRoomInvitation(input: { organizationId: string; id: string; by: string }): Promise<void> {
  return touchInvitation(createAdminClient(), input);
}

/** Continue's check before a new account's link opens anything: false when its pending row's grant no longer holds. */
export async function inviteLinkGrantHolds(token: string): Promise<boolean> {
  return linkGrantHolds(createAdminClient(), token);
}
