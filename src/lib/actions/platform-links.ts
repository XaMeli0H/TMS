"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/guards";
import { emailLink } from "@/lib/email/link-email";
import { emailConfigured } from "@/lib/email/send";
import { recordPlatformAuditEvent } from "@/lib/platform/audit";
import { issueLinkForMember } from "@/lib/platform/invites";
import { teamDirectory } from "@/lib/platform/team-directory";
import { isUuid } from "@/lib/shell/choices";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailOutcome, linkForBrowser, type EmailOutcome } from "@/lib/team/email-note";

// A platform administrator's one-time links for a member of any room, by room
// id and member id (both validated as uuids, the member looked up inside that
// room only). Used where the platform admin is not inside the room: the room
// just created on the rooms screen ("Send again" after a failed email), and
// the last-resort "Show link" (here and on the team screen).
//
// Every call issues a NEW link through the invite flow (issueLinkForMember,
// actor "platform": the same lock-down as "Reset access"), so the earlier link
// stops working; a link is never stored, so an old one cannot be shown again.
// Audit rows go to the member's room through recordPlatformAuditEvent: the
// outcome and email_sent only, never the link, a token or the address.

/** "Send again": the new link, returned only when email is not set up. */
export type PlatformLinkResult = { inviteLink?: string } & EmailOutcome;

const PATHS = ["/settings/team", "/platform/rooms"];

/** The member's account and the room's name, through the service client (the platform admin may not be in the room). */
async function target(roomId: string, memberId: string): Promise<{ userId: string; roomName: string }> {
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
  if (!member.data || !room.data) throw new ActionError("not_found");
  return { userId: (member.data as { user_id: string }).user_id, roomName: (room.data as { name: string }).name };
}

/**
 * "Send again": issues a new link for the member and emails it to the
 * account's address. The result carries the link only when email is not set up.
 */
export async function platformResendLink(roomId: string, memberId: string): Promise<PlatformLinkResult> {
  const s = await requirePlatform();
  const t = await target(roomId, memberId);
  const result = await issueLinkForMember({ organizationId: roomId, userId: t.userId, actor: { kind: "platform", userId: s.userId } });
  for (const p of PATHS) revalidatePath(p);

  let mail: EmailOutcome = { emailSent: false };
  if (emailConfigured()) {
    let to: string | undefined;
    try {
      to = (await teamDirectory(roomId, [t.userId])).get(t.userId)?.email;
    } catch (e) {
      console.error("[platform-links] member address lookup failed:", e instanceof Error ? e.message : "unknown");
    }
    mail = to
      ? await emailLink({ kind: result.kind === "reset" ? "reset" : "invite", to, inviterName: s.profile.full_name, roomName: t.roomName, link: result.inviteLink })
      : emailOutcome({ sent: false, reason: "unavailable" }, "");
  }
  await recordPlatformAuditEvent({
    organizationId: roomId,
    entityType: "member",
    entityId: memberId,
    action: "member.link_issued",
    payload: { outcome: result.kind, user_id: t.userId, credentials_voided: true, email_sent: mail.emailSent },
  });
  const link = linkForBrowser(result.inviteLink, mail);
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
  const result = await issueLinkForMember({ organizationId: roomId, userId: t.userId, actor: { kind: "platform", userId: s.userId } });
  for (const p of PATHS) revalidatePath(p);
  await recordPlatformAuditEvent({
    organizationId: roomId,
    entityType: "member",
    entityId: memberId,
    action: "member.link_shown",
    payload: { outcome: result.kind, user_id: t.userId, credentials_voided: true, email_sent: false },
  });
  return { inviteLink: result.inviteLink };
}
