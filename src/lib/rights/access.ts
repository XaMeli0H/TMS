// Module rights of a room member (spec 5.3). Pure, no I/O.
//
// Mirrors the SQL helpers module_org_ids / edit_org_ids in migration 0001:
// an inactive member has nothing; a module the room has not enabled is closed
// to everyone ("admin" is always enabled); owner or admin:edit gives edit on
// everything else; otherwise the member's own key decides. Change both together.
import { MODULE_KEYS, type AccessLevel, type ModuleAccess, type ModuleKey } from "./modules";

type MemberRights = { is_owner: boolean; is_active: boolean; module_access: ModuleAccess };

function isLevel(v: unknown): v is AccessLevel {
  return v === "view" || v === "edit";
}

function rank(v: unknown): number {
  return v === "edit" ? 2 : v === "view" ? 1 : 0;
}

function hasFullRights(m: { is_owner: boolean; module_access: ModuleAccess }): boolean {
  return m.is_owner || m.module_access.admin === "edit";
}

/** The member's level on `module` in a room with `enabledModules`, or null for no access. */
export function accessLevel(m: MemberRights, enabledModules: readonly string[], module: ModuleKey): AccessLevel | null {
  if (!m.is_active) return null;
  if (module !== "admin" && !enabledModules.includes(module)) return null;
  if (hasFullRights(m)) return "edit";
  const own = m.module_access[module];
  return isLevel(own) ? own : null;
}

/** Room administrator: active, and owner or admin:edit. */
export function isOrgAdmin(m: MemberRights): boolean {
  return m.is_active && hasFullRights(m);
}

/**
 * Nobody grants more than they have (spec 5.3). Owner and admin:edit may grant
 * anything; anyone else may grant each module only up to their own level, and
 * `admin` only up to their own `admin`. Reports the first module over the
 * ceiling in catalogue order.
 *
 * `previous` is what the member holds now. Only a module whose level rises
 * above `previous` is a grant and is checked against the granter's ceiling;
 * keeping a level (a harmless re-save) or lowering and removing one is always
 * allowed. Without `previous` every requested level counts as new.
 */
export function checkGrant(
  granter: { is_owner: boolean; module_access: ModuleAccess },
  requested: ModuleAccess,
  previous: ModuleAccess = {},
): { ok: true } | { ok: false; module: ModuleKey } {
  if (hasFullRights(granter)) return { ok: true };
  for (const key of MODULE_KEYS) {
    const want = rank(requested[key]);
    if (want > rank(previous[key]) && want > rank(granter.module_access[key])) return { ok: false, module: key };
  }
  return { ok: true };
}

/** Untrusted input (form, JSON) → ModuleAccess: known keys with "view" or "edit" only. */
export function sanitizeModuleAccess(raw: unknown): ModuleAccess {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const out: ModuleAccess = {};
  for (const key of MODULE_KEYS) {
    if (!Object.hasOwn(raw, key)) continue;
    const v = (raw as Record<string, unknown>)[key];
    if (isLevel(v)) out[key] = v;
  }
  return out;
}
