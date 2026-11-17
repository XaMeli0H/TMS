import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { ActionError } from "@/lib/actions/action-error";
import { displayZone } from "@/lib/format/datetime";
import { isAuthOutage } from "@/lib/supabase/auth-outage";
import { createClient } from "@/lib/supabase/server";
import type { Organization, OrganizationMember, Profile } from "@/types/database";
import { COOKIE } from "./cookies";

// Pure helper, kept importable from here for server code.
export { hasModuleAccess } from "./module-access";

/** Zone used when there is no active room (matches the SQL default of organizations.timezone). */
const DEFAULT_TIMEZONE = "America/Chicago";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SessionContext {
  userId: string;
  email: string;
  profile: Profile;
  isPlatformAdmin: boolean;
  /** The user's own active memberships in non-archived rooms, oldest first. */
  memberships: { organization: Organization; member: OrganizationMember }[];
  /** Active room, or null when the user has none. */
  organization: Organization | null;
  /** The user's membership in the active room; null only for a platform admin in a room he does not belong to. */
  member: OrganizationMember | null;
  /**
   * IANA zone of the active room, or the default. Business days and periods
   * (todayIn, pay weeks, report periods, due dates, exports, print) use only this.
   */
  timezone: string;
  /**
   * The zone EVENT times are shown in to this person (created, changed,
   * history, last sync, ETA): profiles.timezone when set, else `timezone`.
   * Never for business days or stop times.
   */
  displayTimezone: string;
}

export type OrgSessionContext = SessionContext & { organization: Organization };

/** A membership row with its room embedded; RLS returns `organization: null` for a room the user may not see. */
type MemberRow = OrganizationMember & { organization: Organization | null };

/**
 * Picks the user's rooms and the active one. Pure: plain data in, plain data out.
 *
 * Only an active membership in a non-archived room counts (Review Focus 2: a
 * deactivated member or an archived room loses access on the next request).
 * The cookie is honoured only when it names one of those rooms; a platform
 * admin's cookie may also name any non-archived room (`cookieRoom`, loaded by
 * the caller), which he then sees without a member row. Otherwise the first
 * membership, or no room.
 */
export function resolveRooms(input: {
  rows: MemberRow[];
  cookieOrgId: string | null;
  isPlatformAdmin: boolean;
  cookieRoom: Organization | null;
}): Pick<SessionContext, "memberships" | "organization" | "member"> {
  const memberships: SessionContext["memberships"] = [];
  for (const { organization, ...member } of input.rows) {
    if (!member.is_active || !organization || organization.archived_at !== null) continue;
    memberships.push({ organization, member });
  }
  const own = memberships.find((m) => m.organization.id === input.cookieOrgId);
  if (own) return { memberships, organization: own.organization, member: own.member };
  const room = input.cookieRoom;
  if (input.isPlatformAdmin && room && room.id === input.cookieOrgId && room.archived_at === null) {
    return { memberships, organization: room, member: null };
  }
  const first = memberships[0];
  return first ? { memberships, organization: first.organization, member: first.member } : { memberships, organization: null, member: null };
}

/**
 * A user whose `banned_until` lies in the future is treated as signed out. The
 * invite flow bans an account while a one-time link is outstanding, and Auth
 * still answers GET /auth/v1/user for a banned user's live access token.
 */
export function isBanned(bannedUntil: string | null | undefined, now: Date = new Date()): boolean {
  if (!bannedUntil) return false;
  const t = Date.parse(bannedUntil);
  return Number.isFinite(t) && t > now.getTime();
}

/** Logs the cause on the server and fails the request with a code the client can show. */
function unavailable(cause: string): never {
  console.error("[session] unavailable:", cause);
  throw new ActionError("session_unavailable");
}

/**
 * The signed-in user with rooms and rights, or null without a session.
 *
 * Memberships come from the database on every request (never from the JWT or a
 * cookie), so a change of rights applies on the next request. React `cache()`
 * dedupes the lookup within one request: layout, page and actions share it.
 * An Auth outage or a database failure throws ActionError("session_unavailable")
 * (the error boundary offers a retry) instead of looking like "no room" or
 * "signed out".
 */
export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const supabase = await createClient();
  // getUser() asks the Auth server, so a deleted or banned user is out at once.
  const { data: userData, error: userError } = await supabase.auth.getUser();
  const user = userData.user;
  if (!user) {
    if (isAuthOutage(userError)) unavailable(`auth: ${userError?.message}`);
    return null;
  }
  if (isBanned((user as { banned_until?: string | null }).banned_until)) return null;

  const [profileRes, membersRes, platformRes, cookieStore] = await Promise.all([
    // Named columns, not *: a later migration may close created_at and updated_at to other readers (docs/deployment.md, 9).
    supabase.from("profiles").select("id, full_name, theme, timezone, release_seen").eq("id", user.id).maybeSingle(),
    supabase
      .from("organization_members")
      .select("*, organization:organizations(*)")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .order("organization_id", { ascending: true }),
    supabase.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle(),
    cookies(),
  ]);
  const failed = profileRes.error ?? membersRes.error ?? platformRes.error;
  if (failed) unavailable(failed.message);
  if (!profileRes.data) unavailable("profile missing");

  const rows = (membersRes.data ?? []) as MemberRow[];
  const isPlatformAdmin = platformRes.data !== null;
  const cookieOrgId = cookieStore.get(COOKIE.activeOrg)?.value ?? null;

  let cookieRoom: Organization | null = null;
  if (isPlatformAdmin && cookieOrgId && UUID_RE.test(cookieOrgId) && !rows.some((r) => r.organization_id === cookieOrgId)) {
    const { data, error } = await supabase.from("organizations").select("*").eq("id", cookieOrgId).is("archived_at", null).maybeSingle();
    if (error) unavailable(error.message);
    cookieRoom = (data as Organization | null) ?? null;
  }

  const rooms = resolveRooms({ rows, cookieOrgId, isPlatformAdmin, cookieRoom });
  const profile = profileRes.data as Profile;
  const timezone = rooms.organization?.timezone ?? DEFAULT_TIMEZONE;
  return {
    userId: user.id,
    email: user.email ?? "",
    profile,
    isPlatformAdmin,
    ...rooms,
    timezone,
    displayTimezone: displayZone(profile.timezone, timezone),
  };
});
