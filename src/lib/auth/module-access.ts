// Pure rights check on a session, safe to import from client components
// (only types come from the server-only session module).
import { accessLevel } from "@/lib/rights/access";
import type { AccessLevel, ModuleKey } from "@/lib/rights/modules";
import type { SessionContext } from "./session";

/**
 * May the session use `module` at `level` (default "view") in its active room?
 *
 * A platform admin has every level of every module the room has switched on,
 * and "admin" always; a module the room has switched off is off for him too
 * (final review A, Minor 10), so pages, actions and the menu agree with what
 * the room's own members see. Row-level security stays wider on purpose
 * (module_org_ids / edit_org_ids give him every non-archived room): the
 * guards are the layer that decides here, the database is the backstop.
 */
export function hasModuleAccess(s: SessionContext, module: ModuleKey, level: AccessLevel = "view"): boolean {
  if (s.isPlatformAdmin) return module === "admin" || (s.organization?.enabled_modules.includes(module) ?? false);
  if (!s.organization || !s.member) return false;
  const got = accessLevel(s.member, s.organization.enabled_modules, module);
  return level === "edit" ? got === "edit" : got !== null;
}
