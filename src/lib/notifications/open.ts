// Opening a notice (/notifications/<id>, the push's address): where to send
// the browser, and whether to switch the active room first. Pure.

export const GONE_PATH = "/notifications?gone=1";

type OpenSession = {
  organization: { id: string } | null;
  memberships: readonly { organization: { id: string; archived_at: string | null }; member: { is_active: boolean } }[];
};

/** A same-site path only: one leading slash, never "//" or a backslash. */
const safePath = (href: string) => href.startsWith("/") && !href.startsWith("//") && !href.includes("\\");

/**
 * `row` is the caller's own row as notification_inbox shows it (so it is
 * already one they may read), or null. A row of another room is opened only
 * when the user is an active member of that room; the room is switched first.
 */
export function openTarget(s: OpenSession, row: { organization_id: string; href: string } | null): { to: string; switchTo: string | null } {
  if (row === null || !safePath(row.href)) return { to: GONE_PATH, switchTo: null };
  if (s.organization?.id === row.organization_id) return { to: row.href, switchTo: null };
  // Active members only, like the room switcher; the inbox shows a platform admin nothing of a room he does not belong to anyway.
  const own = s.memberships.find((m) => m.organization.id === row.organization_id);
  if (!own || !own.member.is_active || own.organization.archived_at !== null) return { to: GONE_PATH, switchTo: null };
  return { to: row.href, switchTo: row.organization_id };
}
