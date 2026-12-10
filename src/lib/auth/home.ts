// Where to send a user who has no particular destination (after sign-in, on a
// page they may not open). Pure, safe to import from client components.
import { hasAttention, HOME_HREF } from "@/lib/home/access";
import { MODULES, type ModuleDef } from "@/lib/rights/modules";
import { hasModuleAccess } from "./module-access";
import type { SessionContext } from "./session";

/** The home screen for whoever has a group on it; else the first module the person may open. `modules` defaults to the real catalogue; tests pass their own. */
export function homePath(s: SessionContext, modules: readonly ModuleDef[] = MODULES): string {
  if (!s.organization) return s.isPlatformAdmin ? "/platform/rooms" : "/no-room";
  // Switched on in this room as well as viewable (hasModuleAccess already requires the first for
  // everyone, a platform admin included; the explicit test keeps the landing rule readable).
  const enabled = s.organization.enabled_modules;
  // Colleague point 13: whoever has a group on the home screen starts there (its page asks the same).
  if (hasAttention((k) => modules.some((m) => m.key === k && m.built) && hasModuleAccess(s, k, "view"))) return HOME_HREF;
  const first = modules.find((m) => m.built && m.href !== null && enabled.includes(m.key) && hasModuleAccess(s, m.key, "view"));
  return first?.href ?? "/settings/profile";
}

/**
 * Where the (app) layout sends a signed-in person who has no room and is not
 * a platform admin, from `pathname` (ACC-9): /no-room, so the URL matches the
 * page, as the guards' no-room refusals do; null on /no-room itself, or when
 * the path is unknown (no x-tms-pathname: the card is shown in place rather
 * than risking a redirect loop).
 */
export function noRoomRedirect(pathname: string): string | null {
  return pathname !== "" && pathname !== "/no-room" ? "/no-room" : null;
}
