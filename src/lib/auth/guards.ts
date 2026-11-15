import "server-only";
import { notFound, redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { MODULES, type AccessLevel, type ModuleDef, type ModuleKey } from "@/lib/rights/modules";
import { createClient } from "@/lib/supabase/server";
import { homePath } from "./home";
import { isFreshLinkSession } from "./link-session";
import { getSessionContext, hasModuleAccess, type OrgSessionContext, type SessionContext } from "./session";

/** Outcome of a module check; anything but "ok" is also the ActionError code. */
export type GuardVerdict = "ok" | "unauthenticated" | "no_room" | "forbidden";

/** Pure decision behind requireModule and assertModule. */
export function guardVerdict(s: SessionContext | null, module: ModuleKey, level: AccessLevel): GuardVerdict {
  if (!s) return "unauthenticated";
  if (!s.organization) return "no_room";
  return hasModuleAccess(s, module, level) ? "ok" : "forbidden";
}

/**
 * Where requireModule sends a signed-in user it refuses: their home page,
 * unless that is the very module just refused (a view-only user on a page
 * that needs edit), which would redirect to itself forever.
 */
export function deniedPath(s: SessionContext, module: ModuleKey, modules: readonly ModuleDef[] = MODULES): string {
  const home = homePath(s, modules);
  return home === modules.find((m) => m.key === module)?.href ? "/settings/profile" : home;
}

/** Pages and layouts: the session, or a redirect to /login. */
export async function requireSession(): Promise<SessionContext> {
  const s = await getSessionContext();
  if (!s) redirect("/login");
  return s;
}

/** Pages: the session in a room with `module` at `level`; otherwise a redirect (login, home or /no-room). */
export async function requireModule(module: ModuleKey, level: AccessLevel = "view"): Promise<OrgSessionContext> {
  const s = await getSessionContext();
  const verdict = guardVerdict(s, module, level);
  if (verdict === "ok") return s as OrgSessionContext;
  if (verdict === "unauthenticated" || !s) redirect("/login");
  redirect(deniedPath(s, module));
}

/** Server actions: like requireModule, but throws ActionError("unauthenticated" | "no_room" | "forbidden"). */
export async function assertModule(module: ModuleKey, level: AccessLevel = "view"): Promise<OrgSessionContext> {
  const s = await getSessionContext();
  const verdict = guardVerdict(s, module, level);
  if (verdict !== "ok") throw new ActionError(verdict);
  return s as OrgSessionContext;
}

/**
 * Server actions: the session of a platform admin; throws
 * ActionError("unauthenticated" | "forbidden") otherwise.
 *
 * Pages call it with `{ page: true }` to answer notFound() instead, so the
 * platform area does not reveal itself to other users.
 */
export async function requirePlatform(opts?: { page?: boolean }): Promise<SessionContext> {
  const s = await getSessionContext();
  if (s?.isPlatformAdmin) return s;
  if (opts?.page) {
    if (!s) redirect("/login");
    notFound();
  }
  throw new ActionError(s ? "forbidden" : "unauthenticated");
}

/**
 * Was the current session created by an invite or recovery link minutes ago?
 * Read from the verified JWT (getClaims), decided by isFreshLinkSession.
 */
export async function hasFreshLinkSession(): Promise<boolean> {
  const { data } = await (await createClient()).auth.getClaims();
  return isFreshLinkSession(data?.claims, Math.floor(Date.now() / 1000));
}
