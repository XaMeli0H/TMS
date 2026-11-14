// Where to send a user who has no particular destination (after sign-in, on a
// page they may not open). Pure, safe to import from client components.
import { MODULES, type ModuleDef } from "@/lib/rights/modules";
import { hasModuleAccess } from "./module-access";
import type { SessionContext } from "./session";

/** `modules` defaults to the real catalogue; tests pass their own. */
export function homePath(s: SessionContext, modules: readonly ModuleDef[] = MODULES): string {
  if (!s.organization) return s.isPlatformAdmin ? "/platform/rooms" : "/no-room";
  const first = modules.find((m) => m.built && m.href !== null && hasModuleAccess(s, m.key, "view"));
  return first?.href ?? "/settings/profile";
}
