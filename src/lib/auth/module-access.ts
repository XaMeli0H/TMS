// Pure rights check on a session, safe to import from client components
// (only types come from the server-only session module).
import { accessLevel } from "@/lib/rights/access";
import type { AccessLevel, ModuleKey } from "@/lib/rights/modules";
import type { SessionContext } from "./session";

/**
 * May the session use `module` at `level` (default "view") in its active room?
 * A platform admin may do everything everywhere (the RLS helpers agree).
 */
export function hasModuleAccess(s: SessionContext, module: ModuleKey, level: AccessLevel = "view"): boolean {
  if (s.isPlatformAdmin) return true;
  if (!s.organization || !s.member) return false;
  const got = accessLevel(s.member, s.organization.enabled_modules, module);
  return level === "edit" ? got === "edit" : got !== null;
}
