// The line a platform admin reads next to a one-time link, shared by the team
// screen's invite (src/lib/actions/team.ts) and room creation
// (src/lib/actions/platform-rooms.ts). Pure; room names only, never a link.
import type { InviteOutcome } from "@/lib/platform/invite-core";

/**
 * What the platform admin must know after a takeover (ruling S2): the old
 * credentials are gone, and where else the account lives, so a membership that
 * should not exist can be deactivated there. For an existing membership of this
 * room: that its rights were left as they were. Undefined for a new account.
 */
export function takeoverNotice(o: Pick<InviteOutcome, "kind" | "firstInvitedBy" | "otherRooms" | "existingMember">): string | undefined {
  if (o.kind !== "takeover") return undefined;
  const lines = ["This person must set a new password with this link. Earlier links, sessions and the earlier password no longer work, and the account stays locked until the link is used."];
  if (o.existingMember) lines.push("They were already on this team: their rights and title were not changed.");
  if (o.firstInvitedBy) lines.push(`First invited by ${o.firstInvitedBy.name}.`);
  if (o.otherRooms.length > 0) lines.push(`Also a member of ${o.otherRooms.map((r) => r.name).join(", ")}.`);
  return lines.join(" ");
}

/**
 * What a platform admin reads after inviting an address that already has an
 * account, without "Add existing account" (migration 0026): it was invited,
 * not reset. A room admin is never told this (src/lib/actions/team.ts).
 * `delivered`: the invitation link went out (or may be passed on); false when
 * nothing could be sent to that account.
 */
export function invitationNotice(delivered: boolean): string {
  return delivered
    ? "This address already has an account. They were sent an invitation and join when they accept it, signed in with their own password, which does not change."
    : "This address already has an account, but no invitation could be sent to it now (a platform administrator's or locked account, an address that changed, or too many open invitations). The invitation is recorded; send a new link later.";
}

/**
 * The audit payload of an invite: the outcome and, only when the invite wrote a
 * membership, the columns it wrote (`after`). An existing membership that was
 * kept as it was is recorded as `membership: "kept"`, with no `after`.
 * Nothing about the email: whether it went out is stored for platform admins
 * only (the delivery record), since a failure, or a send the server held
 * back, would separate one kind of address from another.
 *
 * The room's admins can read this row, so it must not tell an existing account
 * from a new one (migration 0026): a room invitation is recorded as "created"
 * with "membership: created" (its row becomes the membership on Join, with
 * these columns), and no user id is written (the invitation may be bound to
 * no account, and a known account's id is not this room's business before it
 * joins). Never a link, a token or an email address; other rooms are named
 * only in the platform admin's notice.
 */
export function inviteAuditPayload(
  o: Pick<InviteOutcome, "kind" | "voided" | "existingMember">,
  after: Record<string, unknown>,
): Record<string, unknown> {
  return {
    // Every outcome reads as a new invite: an invitation, this room's own half-done invite finished, and a
    // platform admin's takeover (0029, review C2: its detail goes to takeoverAuditPayload, platform only).
    outcome: "created",
    credentials_voided: false,
    ...(o.existingMember ? { membership: "kept" } : { membership: "created", after }),
  };
}

/**
 * A takeover's detail for the platform's own record (platform_audit_log,
 * recordPlatformOnlyAuditEvent), never the room's: that the account's
 * credentials were voided, whether it already had this membership, and the
 * other rooms by id. Null for anything but a takeover.
 */
export function takeoverAuditPayload(o: Pick<InviteOutcome, "kind" | "voided" | "existingMember" | "firstInvitedBy" | "otherRooms">): Record<string, unknown> | null {
  if (o.kind !== "takeover") return null;
  return {
    outcome: "takeover",
    credentials_voided: o.voided,
    membership: o.existingMember ? "kept" : "created",
    first_invited_in: o.firstInvitedBy?.id ?? null,
    other_rooms: o.otherRooms.map((r) => r.id),
  };
}

/** The audit payload of a re-issued link (member.link_issued, member.link_shown): the previous link stops working in every case; nothing about the email. */
export function linkAuditPayload(kind: "relinked" | "reset"): Record<string, unknown> {
  return { outcome: kind, credentials_voided: true };
}

/**
 * The audit payload of Deactivate or Activate on a team row. `linkVoided`:
 * for a member invited before 0026, whether member_deactivate voided a link
 * (as it always was); for a pending row, true for every deactivation of an
 * active row (room_invitation_update), so the room cannot read hidden state
 * (a decline, a send held back) from it (review round 3, H1).
 */
export function memberActiveAuditPayload(before: boolean, after: boolean, linkVoided: boolean): Record<string, unknown> {
  return { before: { is_active: before }, after: { is_active: after }, ...(linkVoided ? { invite_link_voided: true } : {}) };
}
