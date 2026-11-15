import "server-only";
import { teamDirectory } from "@/lib/platform/team-directory";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { OrganizationMember } from "@/types/database";
import { isInvitePending } from "./invite-policy";
import { memberStatus, type TeamMember } from "./view";

/**
 * Every member of the active room, active or not, for the team screen. The
 * rows come through RLS (the caller's own room); emails, names and sign-in
 * times are added from Auth for exactly those users. Call after the page guard.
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
  return members.map((m) => {
    const d = directory.get(m.user_id);
    // Not found in the directory (cannot happen for a member): no claim, so no link is ever offered.
    const account = d?.account ?? { authUser: true, claim: null, enrolled: true, emailMismatch: false, halfFinished: false, isPlatformAdmin: false, rooms: [organizationId] };
    return {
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
      updatedAt: m.updated_at,
      account,
    };
  });
}
