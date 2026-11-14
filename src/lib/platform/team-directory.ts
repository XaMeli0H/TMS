import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { accountFromDirectory, type ClaimState } from "@/lib/team/invite-policy";
import type { AccountState } from "@/lib/team/invite-policy";

// Emails, names, sign-in times and invite state of a room's members. They live
// in Auth and in invite_claims (and a deactivated member's profile is hidden
// from roommates by RLS), so they are read with the service key, but only for
// the user ids the page already got through RLS for its own room, and the SQL
// function returns only users who are members of that room (migration 0001c).

export type DirectoryEntry = {
  email: string;
  fullName: string;
  lastSignInAt: string | null;
  /** The same facts the server's relink decision uses (relinkDecision). */
  account: AccountState;
};

const MAX_IDS = 1000;

type Row = { user_id: string; email: string; full_name: string; last_sign_in_at: string | null; claim_state: ClaimState; is_platform_admin: boolean; in_other_room: boolean };

/**
 * Call only after the page's guard; `organizationId` is the session's active
 * room. `full`: the viewer is a platform admin, who also needs every member's
 * platform-admin and other-room facts (for "Reset access").
 */
export async function teamDirectory(organizationId: string, userIds: string[], full = false): Promise<Map<string, DirectoryEntry>> {
  const out = new Map<string, DirectoryEntry>();
  const ids = [...new Set(userIds)];
  for (let i = 0; i < ids.length; i += MAX_IDS) {
    const { data, error } = await createAdminClient().rpc("team_auth_directory", { p_org: organizationId, p_user_ids: ids.slice(i, i + MAX_IDS), p_full: full });
    if (error) throw new Error(`team directory: ${error.message}`);
    for (const r of (data ?? []) as Row[]) {
      out.set(r.user_id, {
        email: r.email,
        fullName: r.full_name,
        lastSignInAt: r.last_sign_in_at,
        account: accountFromDirectory({ userId: r.user_id, room: organizationId, claimState: r.claim_state, isPlatformAdmin: r.is_platform_admin, inOtherRoom: r.in_other_room }),
      });
    }
  }
  return out;
}
