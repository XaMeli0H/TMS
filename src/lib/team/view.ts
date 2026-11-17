// The team table's rows, filters and order. Pure: the page loads the room's
// members (a short list) and shapes them here; the URL holds the state (spec 5.7).
import { filterSchemas } from "@/lib/grid/url-state";
import type { FilterDef, GridSchema, GridState } from "@/lib/grid/types";
import type { ModuleAccess } from "@/lib/rights/modules";
import type { InvitationRow } from "@/lib/platform/invitation-core";
import type { DeliveryState } from "./invitation-policy";
import { accountForInvitation, isInvitePending, type AccountState } from "./invite-policy";

export type MemberStatus = "active" | "invited" | "deactivated";

export type TeamMember = {
  /** organization_members.id */
  id: string;
  userId: string;
  name: string;
  email: string;
  title: string | null;
  isOwner: boolean;
  isActive: boolean;
  moduleAccess: ModuleAccess;
  status: MemberStatus;
  lastSignInAt: string | null;
  /** When the person joined this room: the membership's creation (for a pending row, the row's). */
  memberSince: string;
  updatedAt: string;
  /** Invite facts for "New invite link" (relinkDecision), from the directory. */
  account: AccountState;
  /** What became of the last link's email: loaded for a platform admin only (a room admin is always told it went out). */
  delivery?: { state: DeliveryState; at: string; error?: string | null };
};

export const STATUS_LABEL: Record<MemberStatus, string> = { active: "Active", invited: "Invited", deactivated: "Deactivated" };

export const TEAM_FILTERS: FilterDef[] = [
  { key: "status", label: "Status", type: "enum", options: (Object.keys(STATUS_LABEL) as MemberStatus[]).map((v) => ({ value: v, label: STATUS_LABEL[v] })) },
];

export const TEAM_SCHEMA: GridSchema = {
  sortable: ["name", "email", "title", "status", "last_sign_in"],
  filters: filterSchemas(TEAM_FILTERS),
  defaultSort: { key: "name", dir: "asc" },
};

/** Deactivated wins; then "invited" while this room holds the account's pending claim (isInvitePending). */
export function memberStatus(isActive: boolean, invitePending: boolean): MemberStatus {
  if (!isActive) return "deactivated";
  return invitePending ? "invited" : "active";
}

/**
 * The sign-in the team screen shows: none while the member has not finished
 * the invite (opening the link signs the account in once, R-10), else Auth's.
 */
export function memberSignInAt(m: Pick<TeamMember, "status" | "lastSignInAt" | "memberSince">): string | null {
  if (m.status === "invited" || signInBeforeJoining(m)) return null;
  return m.lastSignInAt;
}

/**
 * A sign-in older than the membership was made before the person joined this
 * room (an account that existed elsewhere, or the Continue of a new one): it
 * is not this room's business and would tell the room the account is older
 * than its invite (review round 3, L1). The screen shows "—" until the first
 * sign-in after joining.
 */
export function signInBeforeJoining(m: Pick<TeamMember, "lastSignInAt" | "memberSince">): boolean {
  return m.lastSignInAt !== null && Date.parse(m.lastSignInAt) < Date.parse(m.memberSince);
}

const ORDER: Record<MemberStatus, number> = { active: 0, invited: 1, deactivated: 2 };

function sortValue(m: TeamMember, key: string): string | number {
  if (key === "email") return m.email.toLowerCase();
  if (key === "title") return (m.title ?? "").toLowerCase();
  if (key === "status") return ORDER[m.status];
  if (key === "last_sign_in") {
    const at = memberSignInAt(m);
    return at ? Date.parse(at) : 0;
  }
  return (m.name || m.email).toLowerCase();
}

/** Rows matching the state's status filter and quick search, in its order (ties by email, then id). */
export function viewTeam(rows: TeamMember[], state: GridState): TeamMember[] {
  const statuses = state.filters.enums.status;
  const q = state.q.trim().toLowerCase();
  const out = rows.filter((m) => (!statuses || statuses.includes(m.status)) && (!q || `${m.name} ${m.email} ${m.title ?? ""}`.toLowerCase().includes(q)));
  const key = state.sort?.key ?? "name";
  const dir = state.sort?.dir === "desc" ? -1 : 1;
  return out.sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x < y) return -dir;
    if (x > y) return dir;
    return a.email < b.email ? -1 : a.email > b.email ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * A room invitation of an existing account (migration 0026) as a team row,
 * exactly as this room's own unfinished invite of a new account looks: status
 * from the same rule (Invited, or Deactivated), the name the inviter typed
 * (never the account's own profile name), no last sign-in (never another
 * room's activity), the same invite facts (accountForInvitation). Its id is
 * the invitation's, which becomes the membership's id on Join.
 */
export function invitationRow(i: InvitationRow, organizationId: string): TeamMember {
  const userId = i.user_id ?? i.id;
  const account = accountForInvitation(organizationId, userId);
  return {
    id: i.id,
    userId,
    name: i.full_name,
    email: i.email,
    title: i.title,
    isOwner: i.is_owner,
    isActive: i.is_active,
    moduleAccess: i.module_access,
    status: memberStatus(i.is_active, isInvitePending(account, organizationId)),
    lastSignInAt: null,
    memberSince: i.created_at,
    updatedAt: i.updated_at,
    account,
  };
}
