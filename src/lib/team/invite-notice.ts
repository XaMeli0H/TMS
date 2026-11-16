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
 * The audit payload of an invite: the outcome and, only when the invite wrote a
 * membership, the columns it wrote (`after`). An existing membership that was
 * kept as it was is recorded as `membership: "kept"`, with no `after`.
 * `email_sent`: whether the link also went out by email (true or false only).
 * Never a link, a token or an email address; other rooms are named only in
 * the notice.
 */
export function inviteAuditPayload(
  o: Pick<InviteOutcome, "kind" | "userId" | "voided" | "existingMember">,
  after: Record<string, unknown>,
  emailSent: boolean,
): Record<string, unknown> {
  return {
    outcome: o.kind,
    user_id: o.userId,
    credentials_voided: o.voided,
    ...(o.existingMember ? { membership: "kept" } : { membership: "created", after }),
    email_sent: emailSent,
  };
}
