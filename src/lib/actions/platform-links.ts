"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/guards";
import { emailLink } from "@/lib/email/link-email";
import { emailConfigured } from "@/lib/email/send";
import { recordPlatformAuditEvent } from "@/lib/platform/audit";
import { completeRoomInvite, issueLinkForMember, relinkPendingNewAccount } from "@/lib/platform/invites";
import { recordLinkDelivery, reissueRoomInvitation, roomInvitation, type InvitationRow } from "@/lib/platform/room-invitations";
import { teamDirectory } from "@/lib/platform/team-directory";
import { isUuid } from "@/lib/shell/choices";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailOutcome, linkForBrowser, type EmailOutcome } from "@/lib/team/email-note";
import { deliveryState, silentEmailOutcome } from "@/lib/team/invitation-policy";
import { linkAuditPayload } from "@/lib/team/invite-notice";

// A platform administrator's one-time links for a member of any room, by room
// id and member id (both validated as uuids, the member looked up inside that
// room only). Used where the platform admin is not inside the room: the room
// just created on the rooms screen ("Send again" after a failed email), and
// the last-resort "Show link" (here and on the team screen).
//
// Every call issues a NEW link through the invite flow (issueLinkForMember,
// actor "platform": the same lock-down as "Reset access"), so the earlier link
// stops working; a link is never stored, so an old one cannot be shown again.
// A room invitation's row (migration 0026: an existing account not yet
// joined) gets a new invitation link instead, which changes nothing on the
// account; one the database decides not to send is a look-alike link.
// Audit rows go to the member's room through recordPlatformAuditEvent: the
// outcome and email_sent only, never the link, a token or the address.

/** "Send again": the new link, returned only when email is not set up. */
export type PlatformLinkResult = { inviteLink?: string } & EmailOutcome;

const PATHS = ["/settings/team", "/platform/rooms"];

type Target = { kind: "member"; userId: string; roomName: string } | { kind: "invitation"; email: string; roomName: string; row: InvitationRow };

/** The member's account (or the room invitation's address) and the room's name, through the service client (the platform admin may not be in the room). */
async function target(roomId: string, memberId: string): Promise<Target> {
  if (!isUuid(roomId) || !isUuid(memberId)) throw new ActionError("invalid_input");
  const svc = createAdminClient();
  const [member, room] = await Promise.all([
    svc.from("organization_members").select("user_id").eq("id", memberId).eq("organization_id", roomId).maybeSingle(),
    svc.from("organizations").select("name").eq("id", roomId).maybeSingle(),
  ]);
  if (member.error || room.error) {
    console.error("[platform-links] lookup failed:", member.error?.message ?? room.error?.message);
    throw new ActionError("save_failed");
  }
  if (!room.data) throw new ActionError("not_found");
  const roomName = (room.data as { name: string }).name;
  if (member.data) return { kind: "member", userId: (member.data as { user_id: string }).user_id, roomName };
  const invitation = await roomInvitation(roomId, memberId);
  if (!invitation) throw new ActionError("not_found");
  return { kind: "invitation", email: invitation.email, roomName, row: invitation };
}

/** A new link for the target: the invite flow's for a member, a new invitation link for an invitation. */
async function issueFor(t: Target, roomId: string, memberId: string, actorId: string, inviterName: string): Promise<{ kind: "relinked" | "reset"; url: string; delivered: boolean; emailKind: "join" | "invite" }> {
  if (t.kind === "invitation") {
    const actor = { kind: "platform" as const, userId: actorId };
    // By what is behind the pending row: an existing account's invitation link, a new account's set-password link, or the invite completed now.
    if (t.row.kind === "existing") {
      const issued = await reissueRoomInvitation({ organizationId: roomId, id: memberId });
      return { kind: "relinked", url: issued.url, delivered: issued.delivered, emailKind: "join" };
    }
    if (t.row.kind === "new" && t.row.user_id) {
      const r = await relinkPendingNewAccount({ organizationId: roomId, userId: t.row.user_id, actor });
      return { kind: "relinked", url: r.inviteLink, delivered: true, emailKind: "invite" };
    }
    const o = await completeRoomInvite(
      { organizationId: roomId, email: t.row.email, fullName: t.row.full_name, title: t.row.title, moduleAccess: t.row.module_access, isOwner: t.row.is_owner, actor, addExisting: false, inviterName },
      memberId,
    );
    return { kind: "relinked", url: o.inviteLink, delivered: o.delivered, emailKind: o.kind === "invited" ? "join" : "invite" };
  }
  const result = await issueLinkForMember({ organizationId: roomId, userId: t.userId, actor: { kind: "platform", userId: actorId } });
  return { kind: result.kind, url: result.inviteLink, delivered: true, emailKind: "invite" };
}

/**
 * "Send again": issues a new link for the member and emails it to the
 * account's address. The result carries the link only when email is not set up.
 */
export async function platformResendLink(roomId: string, memberId: string): Promise<PlatformLinkResult> {
  const s = await requirePlatform();
  const t = await target(roomId, memberId);
  const result = await issueFor(t, roomId, memberId, s.userId, s.profile.full_name);
  for (const p of PATHS) revalidatePath(p);

  let mail: EmailOutcome = { emailSent: false };
  if (t.kind === "invitation") {
    mail = result.delivered
      ? await emailLink({ kind: result.emailKind, to: t.email, inviterName: s.profile.full_name, roomName: t.roomName, link: result.url })
      : silentEmailOutcome(t.email, emailConfigured());
  } else if (emailConfigured()) {
    let to: string | undefined;
    try {
      to = (await teamDirectory(roomId, [t.userId])).get(t.userId)?.email;
    } catch (e) {
      console.error("[platform-links] member address lookup failed:", e instanceof Error ? e.message : "unknown");
    }
    mail = to
      ? await emailLink({ kind: result.kind === "reset" ? "reset" : "invite", to, inviterName: s.profile.full_name, roomName: t.roomName, link: result.url })
      : emailOutcome({ sent: false, reason: "unavailable" }, "");
  }
  await recordPlatformAuditEvent({
    organizationId: roomId,
    entityType: "member",
    entityId: memberId,
    action: "member.link_issued",
    payload: linkAuditPayload(result.kind),
  });
  // The truth about the email, for platform admins (the room's audit carries nothing about it).
  await recordLinkDelivery({
    organizationId: roomId,
    target: t.kind === "invitation" ? { kind: "invitation", id: memberId } : { kind: "claim", userId: t.userId },
    state: deliveryState(result.delivered, mail, emailConfigured()),
  });
  const link = linkForBrowser(result.url, mail);
  return { ...(link ? { inviteLink: link } : {}), ...mail };
}

/**
 * "Show link", the platform administrator's last resort after an email could
 * not be sent: issues a new link (the one that failed to go out stops working)
 * and returns it to this platform admin only, unsent. Recorded as
 * member.link_shown, without the link.
 */
export async function platformShowLink(roomId: string, memberId: string): Promise<{ inviteLink: string }> {
  const s = await requirePlatform();
  const t = await target(roomId, memberId);
  const result = await issueFor(t, roomId, memberId, s.userId, s.profile.full_name);
  for (const p of PATHS) revalidatePath(p);
  await recordPlatformAuditEvent({
    organizationId: roomId,
    entityType: "member",
    entityId: memberId,
    action: "member.link_shown",
    payload: linkAuditPayload(result.kind),
  });
  return { inviteLink: result.url };
}
