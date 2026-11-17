"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/guards";
import { LINK_TOKEN_RE } from "@/lib/platform/link-token";
import { declineWithInvitation, joinWithInvitation } from "@/lib/platform/room-invitations";
import { writeActiveRoomCookie } from "@/lib/shell/cookie-options";

// The person's answer to a room invitation (migration 0026), from the
// acceptance page at /auth/callback. Both run on the person's OWN session
// (requireSession): the database acts only when the invitation behind the
// link is that session's account (room_invitation_accept / _decline), so a
// link forwarded to someone else does nothing for them. Nothing about the
// account (password, sessions, profile, other memberships) changes.
//
// Join writes the membership and its audit row in the room inside the same
// database transaction (member.joined). Decline writes nothing the room can
// read: its admins must not tell a decline from a link nobody used. The token
// travels only in the form's hidden field; it is never logged.

function tokenOf(form: FormData): string {
  const v = form.get("token_hash");
  return typeof v === "string" && LINK_TOKEN_RE.test(v) ? v : "";
}

/** The acceptance page again, for the same link: it shows what became of the invitation. */
function pageOf(token: string): string {
  return `/auth/callback?${new URLSearchParams({ token_hash: token, type: "invite", step: "invitation" }).toString()}`;
}

/**
 * "Join <Room>". The active room stays the one this browser had: the new room
 * appears in the room switcher, and the person moves to it only by choosing it.
 */
export async function joinRoomInvitation(form: FormData): Promise<void> {
  const s = await requireSession();
  const token = tokenOf(form);
  if (!token) redirect("/login?error=link_invalid");
  const result = await joinWithInvitation(token, s.userId);
  if (result.status === "not_ready" || result.status === "revoked") redirect(`${pageOf(token)}&answer=${result.status}`);
  if (result.status !== "joined") redirect(pageOf(token));
  // Pin the room this browser was in, so the new (or an older) membership never becomes active by itself.
  if (s.organization) await writeActiveRoomCookie(s.organization.id);
  revalidatePath("/", "layout");
  redirect("/");
}

/** "Decline". The page then says so; the room sees nothing. */
export async function declineRoomInvitation(form: FormData): Promise<void> {
  const s = await requireSession();
  const token = tokenOf(form);
  if (!token) redirect("/login?error=link_invalid");
  const result = await declineWithInvitation(token, s.userId);
  redirect(result === "declined" ? `${pageOf(token)}&answer=declined` : pageOf(token));
}
