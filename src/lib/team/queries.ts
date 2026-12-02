import "server-only";
import { roomInvitations, roomLinkDeliveries } from "@/lib/platform/room-invitations";
import { teamDirectory } from "@/lib/platform/team-directory";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { OrganizationMember } from "@/types/database";
import { isInvitePending } from "./invite-policy";
import { invitationRow, memberStatus, type TeamMember } from "./view";

/**
 * Every member of the active room, active or not, and every room invitation
 * not yet accepted, as one list for the team screen (oldest first). Member
 * rows come through RLS (the caller's own room); emails, names and sign-in
 * times are added from Auth for exactly those users. Invitations are read
 * with the service key for this room only; one whose account is already a
 * member is left out. Call after the page guard.
 */
export async function loadTeam(organizationId: string, viewerIsPlatformAdmin = false): Promise<TeamMember[]> {
  const supabase = await createClient();
  const members = await readAll<OrganizationMember>((from, to) =>
    supabase
      .from("organization_members")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  const directory = await teamDirectory(
    organizationId,
    members.map((m) => m.user_id),
    viewerIsPlatformAdmin,
  );
  const invitations = await roomInvitations(organizationId);
  const memberUsers = new Set(members.map((m) => m.user_id));
  const rows: { at: string; id: string; row: TeamMember }[] = members.map((m) => {
    const d = directory.get(m.user_id);
    // Not found in the directory (cannot happen for a member): no claim, so no link is ever offered.
    const account = d?.account ?? { authUser: true, claim: null, enrolled: true, emailMismatch: false, halfFinished: false, isPlatformAdmin: false, rooms: [organizationId] };
    const row: TeamMember = {
      id: m.id,
      userId: m.user_id,
      name: d?.fullName ?? "",
      email: d?.email ?? "",
      title: m.title,
      isOwner: m.is_owner,
      isActive: m.is_active,
      moduleAccess: m.module_access,
      status: memberStatus(m.is_active, isInvitePending(account, organizationId)),
      lastSignInAt: d?.lastSignInAt ?? null,
      memberSince: m.created_at,
      updatedAt: m.updated_at,
      account,
    };
    return { at: m.created_at, id: m.id, row };
  });
  for (const i of invitations) if (!i.user_id || !memberUsers.has(i.user_id)) rows.push({ at: i.created_at, id: i.id, row: invitationRow(i, organizationId) });
  const sorted = rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((x) => x.row);
  if (!viewerIsPlatformAdmin) return sorted;
  // The real fate of each link's email: a platform admin's screen only.
  const deliveries = await roomLinkDeliveries(organizationId);
  const invitationIds = new Set(invitations.map((i) => i.id));
  return sorted.map((m) => {
    const d = invitationIds.has(m.id) ? deliveries.invitations.get(m.id) : deliveries.claims.get(m.userId);
    return d ? { ...m, delivery: d } : m;
  });
}

/** A member's commission terms in this room, newest first; null when the id is not a member of it (an invitation). */
export async function loadCommissionTerms(organizationId: string, memberId: string): Promise<{ id: string; percent: number; valid_from: string }[] | null> {
  const supabase = await createClient();
  const member = await supabase.from("organization_members").select("id").eq("organization_id", organizationId).eq("id", memberId).maybeSingle();
  if (member.error) throw new Error(member.error.message);
  if (!member.data) return null;
  const rows = await readAll<{ id: string; percent: number; valid_from: string }>((from, to) =>
    supabase
      .from("dispatcher_commission_terms")
      .select("id, percent, valid_from")
      .eq("organization_id", organizationId)
      .eq("member_id", memberId)
      .order("valid_from", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to),
  );
  return rows.map((r) => ({ ...r, percent: Number(r.percent) }));
}
