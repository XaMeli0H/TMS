// Who may be invited into a room, and who may be issued a one-time link (spec
// 5.3; Task 7 rulings R1, R3, D1–D7). Pure, no I/O.
//
// Auth sends no email, and the link may be passed on by hand (or emailed by the
// app, src/lib/email/): whoever holds a link IS the account. Issuing a
// link always locks the account down first (migration 0001c, invite_issue): a
// fresh random password nobody knows, a ban, no sessions, no tokens, no other
// sign-in routes. The account opens again only when the holder of our link
// presses Continue, and it is "enrolled" once its password is set on the
// session that Continue created. So a room creates new accounts only; an
// existing account joins a room only through a platform admin, which re-issues
// (and so voids) it; and a room admin may re-issue only an account its room
// invited that has not enrolled yet.

export type ActorKind = "room_admin" | "platform";

/** What the database knows about an email (or a member's account); from invite_account_state. */
export type AccountState = {
  /** An Auth user exists. */
  authUser: boolean;
  /** Our flow's claim on the email or the user. `userId` null: not bound to an Auth user yet. */
  claim: { organizationId: string; userId: string | null } | null;
  /**
   * The person has set their own password on the session our link created.
   * True for an account without a bound claim (seeded, bootstrap): it counts
   * as established.
   */
  enrolled: boolean;
  /** The Auth email no longer equals the claim's email. */
  emailMismatch: boolean;
  /** A claim without user next to its own unfinished Auth user. */
  halfFinished: boolean;
  isPlatformAdmin: boolean;
  /** Rooms where the account has a membership, active or not. */
  rooms: string[];
};

export type InviteRefusal = "invite_unavailable" | "invite_platform_admin" | "invite_existing_account" | "invite_pending_elsewhere";

/** `resume`: create the missing Auth user; bind a half-finished one; or just issue and add the missing membership. */
export type ResumeStep = "create_user" | "bind" | "membership";

export type InviteDecision =
  | { kind: "create" | "already_member" | "takeover" }
  | { kind: "resume"; step: ResumeStep }
  | { kind: "refuse"; code: InviteRefusal };

/**
 * What an invite into `room` does. `addExisting` (the "Add existing account"
 * box) is read only for a platform admin: a room admin who posts it by hand
 * gets what he would get without it, and every existing account outside the
 * room gives a room admin the same neutral refusal. A platform admin with the
 * box issues again even for an existing membership (a takeover that failed
 * half-way is finished by repeating it).
 */
export function inviteDecision(input: { account: AccountState; room: string; actor: ActorKind; addExisting: boolean }): InviteDecision {
  const { account: a, room, actor } = input;
  const box = actor === "platform" && input.addExisting;
  if (a.rooms.includes(room)) return box && !a.isPlatformAdmin ? { kind: "takeover" } : { kind: "already_member" };
  if (!a.authUser && !a.claim) return { kind: "create" };

  if (a.claim?.organizationId === room) {
    if (a.claim.userId === null && !a.authUser) return { kind: "resume", step: "create_user" };
    if (a.halfFinished) return { kind: "resume", step: "bind" };
    if (a.claim.userId !== null && !a.enrolled && !a.emailMismatch && !a.isPlatformAdmin && (actor === "platform" || a.rooms.length === 0)) {
      return { kind: "resume", step: "membership" };
    }
  }

  if (actor !== "platform") return { kind: "refuse", code: "invite_unavailable" };
  if (a.isPlatformAdmin) return { kind: "refuse", code: "invite_platform_admin" };
  // Another room's invite that never got an Auth user: no account exists to add.
  if (!a.authUser) return { kind: "refuse", code: "invite_pending_elsewhere" };
  if (!box) return { kind: "refuse", code: "invite_existing_account" };
  return { kind: "takeover" };
}

/**
 * May `room` issue a fresh link for this member's account? A platform admin:
 * for any active member who is not a platform admin ("relinked" when the
 * account is this room's invite that has not enrolled, otherwise "reset"). A
 * room admin: only for its own not-enrolled invite that is in no other room;
 * every other case gets the same neutral code.
 */
export function relinkDecision(input: { account: AccountState; room: string; actor: ActorKind; memberActive: boolean }):
  | { ok: true; kind: "relinked" | "reset" }
  | { ok: false; code: "member_inactive" | "invite_not_pending" | "invite_platform_admin" } {
  const { account: a, room, actor } = input;
  if (!input.memberActive) return { ok: false, code: "member_inactive" };
  const ownInvite = isInvitePending(a, room);
  if (actor === "platform") {
    if (a.isPlatformAdmin) return { ok: false, code: "invite_platform_admin" };
    return { ok: true, kind: ownInvite ? "relinked" : "reset" };
  }
  if (!ownInvite || a.isPlatformAdmin || a.rooms.some((r) => r !== room)) return { ok: false, code: "invite_not_pending" };
  return { ok: true, kind: "relinked" };
}

/** Invite state of a member as team_auth_directory reports it (migration 0001c). */
export type ClaimState = "none" | "enrolled" | "pending_here" | "pending_elsewhere" | "mismatch";

/** Another room, whichever: the directory does not say which, and the decisions only compare with `room`. */
const ELSEWHERE = "(another room)";

/**
 * A member's AccountState from the directory row, so the team screen decides
 * "Invited" and the link button with the same relinkDecision as the server.
 */
export function accountFromDirectory(r: { userId: string; room: string; claimState: ClaimState; isPlatformAdmin: boolean; inOtherRoom: boolean }): AccountState {
  const claim = r.claimState === "none" ? null : { organizationId: r.claimState === "pending_here" ? r.room : ELSEWHERE, userId: r.userId };
  return {
    authUser: true,
    claim,
    enrolled: r.claimState === "none" || r.claimState === "enrolled",
    emailMismatch: r.claimState === "mismatch",
    halfFinished: false,
    isPlatformAdmin: r.isPlatformAdmin,
    rooms: r.inOtherRoom ? [r.room, ELSEWHERE] : [r.room],
  };
}

/** "Invited" on the team screen: this room's claim, bound, not enrolled, untampered. */
export function isInvitePending(a: AccountState, room: string): boolean {
  return a.claim !== null && a.claim.organizationId === room && a.claim.userId !== null && !a.enrolled && !a.emailMismatch;
}
