import "server-only";
import { getPapersCompleteCount } from "@/lib/accounting/queries";
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { SessionContext } from "@/lib/auth/session";
import { navFor, type NavGroup } from "./nav";

/**
 * The menu (navFor) with its numbers: on Accounting, the loads ready to bill
 * with every paper. Zero shows no number, and a failed count must not take
 * the page down.
 */
export async function navWithCounts(session: SessionContext): Promise<NavGroup[]> {
  const groups = navFor(session);
  const room = session.organization;
  if (!room || !hasModuleAccess(session, "accounting", "view")) return groups;
  if (!groups.some((g) => g.items.some((i) => i.key === "accounting"))) return groups;
  let count: number;
  try {
    count = await getPapersCompleteCount(room.id);
  } catch (e) {
    console.error("[shell] papers count failed:", e instanceof Error ? e.message : String(e));
    return groups;
  }
  if (count === 0) return groups;
  return groups.map((g) => ({ ...g, items: g.items.map((i) => (i.key === "accounting" ? { ...i, count } : i)) }));
}
