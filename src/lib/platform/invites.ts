import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  bindSession,
  completeInvite,
  issueRowLink,
  relinkPendingNew,
  startInvite,
  deactivate,
  enroll,
  enrollCheck,
  finishLink,
  invite,
  linkTimes,
  prepareLink,
  relink,
  type FinishResult,
  type InviteActor,
  type InviteOutcome,
  type InviteRequest,
  type PrepareResult,
  type RelinkOutcome,
} from "./invite-core";

// Server entry points of the invite flow. The flow itself lives in
// invite-core.ts and works on the service client created here, the only place
// that hands it one. Invite and re-link: call only after the caller's guard,
// with the room id (or, for Task 8, the room just created) and the actor from
// the session, never from a form. Continue and enrolment run on a link or a
// link session (src/lib/actions/auth.ts) and act only on the account the
// presented link or the current session names.

export type { FinishResult, InviteActor, InviteKind, InviteOutcome, InviteRequest, PrepareResult, RelinkOutcome, RoomRef } from "./invite-core";
export { LINK_TOKEN_RE } from "./invite-core";

/**
 * Adds a person to a room: a new address gets an account and our one-time
 * link (the account is locked until the link is used); an address that
 * already has an account gets a room invitation that changes nothing on it
 * until the person accepts (migration 0026); a platform admin's "Add existing
 * account" box takes the account over. Throws ActionError: already_member,
 * member_inactive, invite_platform_admin, invite_pending_elsewhere,
 * invite_account_mismatch, invite_retry, invite_failed.
 */
export async function inviteToRoom(req: InviteRequest): Promise<InviteOutcome> {
  return invite(createAdminClient(), req);
}

/**
 * A fresh one-time link for a member of `organizationId` (locks the account
 * down). Throws ActionError: not_found, member_inactive, invite_not_pending,
 * invite_platform_admin, invite_account_mismatch, invite_failed.
 */
export async function issueLinkForMember(input: { organizationId: string; userId: string; actor: InviteActor }): Promise<RelinkOutcome> {
  return relink(createAdminClient(), input);
}

/**
 * Deactivates a member of `organizationId` and voids that room's unused
 * one-time link for the person in the same transaction (the invite flow's
 * lock order). Call only after assertModule("admin", "edit") and the team
 * rules, with the room and the actor from the session. Throws ActionError:
 * not_found, stale_record, forbidden, owner_only, last_owner,
 * cannot_deactivate_self, invalid_input, save_failed.
 */
export async function deactivateMember(input: { organizationId: string; memberId: string; expectedUpdatedAt: string; actorId: string }): Promise<{ linkVoided: boolean }> {
  return deactivate(createAdminClient(), input);
}

/** Continue, step 1. */
export async function prepareInviteLink(token: string): Promise<PrepareResult> {
  return prepareLink(createAdminClient(), token);
}

/** When the link was issued and prepared, read without changing anything (the callback page's countdown); null when unknown. */
export async function inviteLinkTimes(token: string): Promise<{ issuedAt: string; preparedAt: string | null } | null> {
  return linkTimes(createAdminClient(), token);
}

/** Continue, step 2: opens the account and returns an Auth token to verify at once on the visitor's client. */
export async function finishInviteLink(token: string): Promise<FinishResult> {
  return finishLink(createAdminClient(), token);
}

/** Binds the session Continue created. */
export async function bindInviteSession(userId: string, sessionId: string): Promise<boolean> {
  return bindSession(createAdminClient(), userId, sessionId);
}

/** setInitialPassword, before saving: may this session set the first password? */
export async function inviteEnrollCheck(userId: string, sessionId: string): Promise<"free" | "bound" | "wrong_session"> {
  return enrollCheck(createAdminClient(), userId, sessionId);
}

/** setInitialPassword, after saving on the bound session: enrol, end every other session and token. */
export async function inviteEnroll(userId: string, sessionId: string): Promise<"free" | "enrolled" | "wrong_session"> {
  return enroll(createAdminClient(), userId, sessionId);
}

/**
 * The pending row of a room admin's invite, written before anything is looked
 * up about the address (the inviter's answer goes out right after it).
 * Throws ActionError: already_member, owner_only, forbidden, invalid_input.
 */
export async function startRoomInvite(req: InviteRequest): Promise<string> {
  return startInvite(createAdminClient(), req);
}

/** Binds the pending row and issues its link (after the inviter's answer, for a room admin with email set up). */
export async function completeRoomInvite(req: InviteRequest, rowId: string): Promise<InviteOutcome> {
  return completeInvite(createAdminClient(), req, rowId);
}

/** A fresh set-password link for a new account's pending row (invite_issue, purpose relink). */
export async function relinkPendingNewAccount(input: { organizationId: string; userId: string; actor: InviteActor }): Promise<RelinkOutcome> {
  return relinkPendingNew(createAdminClient(), input);
}

/** A new link for a pending row, by what is behind it (issueRowLink); call touchRoomInvitation first. */
export async function issueLinkForRow(input: { row: import("./invitation-core").InvitationRow; actor: InviteActor; inviterName: string }): Promise<{ url: string; delivered: boolean; emailKind: "join" | "invite" }> {
  return issueRowLink(createAdminClient(), input);
}
