// Who may change which member, and how (spec 5.3). Pure, no I/O: the team
// actions (src/lib/actions/team.ts) ask these before they write, so the user
// gets a clear sentence before the database refuses. The database keeps its own
// guards (guard_member_owner, guard_last_owner, the module_access check) as the
// backstop; these rules are at least as strict.
import { checkGrant } from "@/lib/rights/access";
import { MODULES, type ModuleAccess, type ModuleKey } from "@/lib/rights/modules";
import { cleanName } from "@/lib/shell/choices";
import type { OrganizationMember } from "@/types/database";

/** The parts of a membership the rules read. A platform admin acts as `PLATFORM_ACTOR`. */
export type MemberRights = Pick<OrganizationMember, "id" | "is_owner" | "is_active" | "module_access">;

/** Change requested for a member: the full new state of the three rights columns. */
export type MemberChange = { is_owner: boolean; is_active: boolean; module_access: ModuleAccess };

export type ChangeRefusal = "last_owner" | "grant_ceiling" | "self_demote" | "self_rights" | "cannot_deactivate_self" | "owner_only" | "owner_flag_only";

/**
 * A platform admin in a room he does not belong to (session.member is null):
 * full rights, like the RLS helpers give him, and never "self" (no member row
 * has this id). His actions are audited under his own user id.
 */
export const PLATFORM_ACTOR: MemberRights = { id: "platform-admin", is_owner: true, is_active: true, module_access: {} };

function rank(v: unknown): number {
  return v === "edit" ? 2 : v === "view" ? 1 : 0;
}

/**
 * May `actor` move `target` to `next`? `owners` is the number of active owners
 * of the room now. In order:
 *   last_owner             the change would leave the room without an active owner;
 *   cannot_deactivate_self nobody deactivates their own membership;
 *   self_demote            nobody gives up their own ownership;
 *   self_rights            nobody changes their own module rights, up or down (fix round 1,
 *                          ruling 4: the form locks them; a posted change is refused here);
 *   owner_flag_only        a non-owner makes someone owner (ACC-11: "Only an owner can change
 *                          who is an owner.", as the form says under the box);
 *   owner_only             a non-owner changes anything on an owner's row (the database
 *                          refuses this as well: guard_member_owner);
 *   grant_ceiling          anyone raises a module above their own level (re-activation
 *                          re-grants the member's rights).
 */
export function canChangeMember(actor: MemberRights, target: MemberRights, next: MemberChange, owners: number): { ok: true } | { ok: false; code: ChangeRefusal } {
  const self = actor.id === target.id;
  const wasLiveOwner = target.is_owner && target.is_active;
  if (wasLiveOwner && !(next.is_owner && next.is_active) && owners <= 1) return { ok: false, code: "last_owner" };

  if (self) {
    if (target.is_active && !next.is_active) return { ok: false, code: "cannot_deactivate_self" };
    if (target.is_owner && !next.is_owner) return { ok: false, code: "self_demote" };
    for (const m of MODULES) {
      if (rank(next.module_access[m.key]) !== rank(target.module_access[m.key])) return { ok: false, code: "self_rights" };
    }
  }

  if (!actor.is_owner) {
    if (!target.is_owner && next.is_owner) return { ok: false, code: "owner_flag_only" };
    if (target.is_owner) return { ok: false, code: "owner_only" };
  }

  // An inactive member holds nothing; turning them back on grants their rights anew.
  const previous = target.is_active ? target.module_access : {};
  if (!checkGrant(actor, next.module_access, previous).ok) return { ok: false, code: "grant_ceiling" };
  return { ok: true };
}

/**
 * May `actor` get a fresh one-time link for `target`? Whoever opens the link
 * signs in as that person, so the actor must be able to grant everything the
 * person holds: owners only for owners, the module ceiling for everyone else.
 * Never for oneself, never for an inactive member.
 */
export function canIssueLink(actor: MemberRights, target: MemberRights): { ok: true } | { ok: false; code: "forbidden" | "member_inactive" | "owner_only" | "grant_ceiling" } {
  if (actor.id === target.id) return { ok: false, code: "forbidden" };
  if (!target.is_active) return { ok: false, code: "member_inactive" };
  if (target.is_owner && !actor.is_owner) return { ok: false, code: "owner_only" };
  if (!checkGrant(actor, target.module_access).ok) return { ok: false, code: "grant_ceiling" };
  return { ok: true };
}

/** May `actor` make someone an owner (the Owner box of the invite and edit forms)? Owners only; a platform admin acts as one. */
export function canGrantOwner(actor: MemberRights): boolean {
  return actor.is_owner;
}

/**
 * May `actor` invite a person with these rights? The invite writes the
 * membership with the service role, so no database trigger checks a posted
 * owner flag: a non-owner's flag is refused here (owner_flag_only, as when a
 * non-owner ticks Owner on an existing member), and the modules keep the
 * ceiling of every grant (grant_ceiling).
 */
export function canInvite(actor: MemberRights, invite: { is_owner: boolean; module_access: ModuleAccess }): { ok: true } | { ok: false; code: "owner_flag_only" | "grant_ceiling" } {
  if (invite.is_owner && !canGrantOwner(actor)) return { ok: false, code: "owner_flag_only" };
  if (!checkGrant(actor, invite.module_access).ok) return { ok: false, code: "grant_ceiling" };
  return { ok: true };
}

/** Refusals that hide a control instead of answering after the press: they never change while the panel is open. */
const HIDING: readonly ChangeRefusal[] = ["owner_only", "cannot_deactivate_self"];

/**
 * Which member-panel controls `actor` is offered on `target`'s row (m9), from
 * canChangeMember itself: Deactivate/Activate unless that change would be
 * refused with owner_only or cannot_deactivate_self; Edit unless any change of
 * the row would be refused with owner_only. The owner count is left out (fix
 * round 1, ruling 1): in a room with one owner, last_owner would answer first
 * and mask owner_only. A last_owner refusal still answers after the press.
 */
export function memberActions(actor: MemberRights, target: MemberRights): { toggle: boolean; edit: boolean } {
  const same = { is_owner: target.is_owner, is_active: target.is_active, module_access: target.module_access };
  const toggle = canChangeMember(actor, target, { ...same, is_active: !target.is_active }, Number.POSITIVE_INFINITY);
  const edit = canChangeMember(actor, target, same, Number.POSITIVE_INFINITY);
  return { toggle: toggle.ok || !HIDING.includes(toggle.code), edit: edit.ok || edit.code !== "owner_only" };
}

export type LevelChoice = "none" | "view" | "edit";

/**
 * Which choices of the rights matrix `actor` may pick for `target` (null for
 * a new invite), module by module: the same ceiling as canChangeMember (own
 * level, or what an active member already holds; anything for full rights)
 * and, on one's own row, only the current level (self_rights).
 */
export function allowedLevels(actor: MemberRights, target: MemberRights | null): Record<ModuleKey, Record<LevelChoice, boolean>> {
  const full = actor.is_owner || actor.module_access.admin === "edit";
  const self = target !== null && actor.id === target.id;
  const previous = target?.is_active ? target.module_access : {};
  const out = {} as Record<ModuleKey, Record<LevelChoice, boolean>>;
  for (const m of MODULES) {
    const ceiling = full ? 2 : Math.max(rank(actor.module_access[m.key]), rank(previous[m.key]));
    const own = self ? rank(target.module_access[m.key]) : null;
    const ok = (r: number) => (own === null ? r <= ceiling : r === own);
    out[m.key] = { none: ok(0), view: ok(1), edit: ok(2) };
  }
  return out;
}

/**
 * The rights to store for a member of a room whose switched-on modules are
 * `enabled`: a module that is off for the room keeps what the member holds
 * (`stored`; {} for an invite), whatever was posted. The matrix shows such a
 * row disabled ("Off for this company") and a preset never fills it, so a
 * posted level for it is a hand-made one; it is dropped, not refused, and a
 * level the member already holds survives the room switching the module off
 * and on again. `admin` is never off.
 */
export function keepOffModules(posted: ModuleAccess, stored: ModuleAccess, enabled: readonly string[]): ModuleAccess {
  const out: ModuleAccess = {};
  for (const m of MODULES) {
    const off = m.key !== "admin" && !enabled.includes(m.key);
    const level = off ? stored[m.key] : posted[m.key];
    if (level === "view" || level === "edit") out[m.key] = level;
  }
  return out;
}

export const MAX_TITLE = 80;

/** A job title as stored: cleaned like a name; empty means none. */
export function cleanTitle(raw: unknown): { ok: true; value: string | null } | { ok: false; code: "title_too_long" } {
  const v = cleanName(raw);
  if (v.length > MAX_TITLE) return { ok: false, code: "title_too_long" };
  return { ok: true, value: v === "" ? null : v };
}

/**
 * Name of a module's rights row on the team screens (the matrix, the panel, the
 * summary). The stored key `admin` reads "Settings and team" here (decision 10):
 * Edit on it is full access to every module. The menu keeps calling it "Settings".
 */
export const ADMIN_RIGHTS_LABEL = "Settings and team";

/** Under the matrix when the `admin` row is set to Edit (decision 10). */
export const FULL_ACCESS_WARNING = "This person will have full access to every module of this company, whatever the other rows say.";

export function rightsLabel(key: ModuleKey): string {
  if (key === "admin") return ADMIN_RIGHTS_LABEL;
  return MODULES.find((m) => m.key === key)?.label ?? key;
}

/** One line for the team table: "Owner, full access", "Settings and team, full access", "Loads: edit, Trucks: view", "No access". */
export function rightsSummary(m: { is_owner: boolean; module_access: ModuleAccess }): string {
  if (m.is_owner) return "Owner, full access";
  if (m.module_access.admin === "edit") return `${ADMIN_RIGHTS_LABEL}, full access`;
  const parts = MODULES.filter((d) => m.module_access[d.key] === "view" || m.module_access[d.key] === "edit").map((d) => `${rightsLabel(d.key)}: ${m.module_access[d.key]}`);
  return parts.length > 0 ? parts.join(", ") : "No access";
}
