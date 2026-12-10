// Sidebar menu of a session (spec 5.3, 5.7). Pure, safe to import from client components.
import { canSeeFiles } from "@/lib/company-files/access";
import { canSeeDocumentQueue } from "@/lib/documents/queue-access";
import type { IconName } from "@/components/ui/icon";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { hasAttention, HOME_HREF } from "@/lib/home/access";
import type { SessionContext } from "@/lib/auth/session";
import { importSectionsFor } from "@/lib/imports/sections";
import { MODULES, type ModuleDef, type ModuleKey } from "@/lib/rights/modules";
import { parseNavMode } from "./choices";

export interface NavItem {
  key: ModuleKey | "home" | "platform" | "platform-settings" | "settings" | "documents" | "planner" | "import" | "fleet" | "files";
  label: string;
  href: string;
  icon: IconName;
  count?: number;
}

export interface NavGroup {
  key: string;
  label: string;
  items: NavItem[];
}

/** Module groups in menu order (the mockup's labels). The catalogue's "settings" group has no landing page of its own. */
const MODULE_GROUPS: { key: ModuleDef["group"]; label: string }[] = [
  { key: "operations", label: "Operations" },
  { key: "fleet", label: "Fleet" },
  { key: "company", label: "Company" },
  { key: "backOffice", label: "Back office" },
];

/** Phase 4, task 6: the Unconfirmed uploads queue, right under Loads, for whoever may open it (canSeeDocumentQueue: Loads and Accounting, or loads edit since decision 14). */
const DOCUMENTS_ITEM: NavItem = { key: "documents", label: "Unconfirmed uploads", href: "/loads/documents", icon: "doc" };

/** Phase 9: the Planner board, right under Live map, for the same people (it belongs to the dispatch module; its page asks the same right). */
const PLANNER_ITEM: NavItem = { key: "planner", label: "Planner", href: "/planner", icon: "cal" };

/** The Fleet board (feedback item 9): first in the Fleet group, for whoever sees trucks (its page asks the same right). */
const FLEET_ITEM: NavItem = { key: "fleet", label: "Fleet", href: "/fleet", icon: "users" };

/** Files (group 5): last in Back office, for whoever may view Safety or Accounting (canSeeFiles; its page asks the same). */
const FILES_ITEM: NavItem = { key: "files", label: "Files", href: "/files", icon: "doc" };

/** The home screen "What needs attention today" (colleague point 13): first in the menu, for whoever has a group on it (hasAttention; its page asks the same). */
const HOME_ITEM: NavItem = { key: "home", label: "Home", href: HOME_HREF, icon: "home" };

/** Phase 12: Import, in the Settings group after Settings, for a session that may import at least one section (edit on trucks, trailers, drivers, customers, places, or loads for the load history). */
const IMPORT_ITEM: NavItem = { key: "import", label: "Import", href: "/import", icon: "upload" };

/**
 * Only modules that are built, enabled in the active room and accessible to
 * the session; no placeholder items (spec 5.3). First of all, "Home" for whoever
 * has a group on the home screen (hasAttention). Under Loads, "Unconfirmed
 * uploads" for a session with accounting view or loads edit too (canSeeDocumentQueue; its page asks the same);
 * under Live map, "Planner" (Phase 9: the same dispatch module and right).
 * A "Platform" group for platform admins; "Settings" always, last, with
 * "Import" under it for whoever may import a section (importSectionsFor). `modules`
 * defaults to the real catalogue; tests pass their own.
 */
export function navFor(s: SessionContext, modules: readonly ModuleDef[] = MODULES): NavGroup[] {
  const room = s.organization;
  const visible = (m: ModuleDef): m is ModuleDef & { href: string } =>
    room !== null && m.built && m.href !== null && room.enabled_modules.includes(m.key) && hasModuleAccess(s, m.key, "view");

  const groups: NavGroup[] = [];
  if (room !== null && hasAttention((k) => modules.some((m) => m.key === k && m.built) && hasModuleAccess(s, k, "view"))) groups.push({ key: "home", label: "Today", items: [HOME_ITEM] });
  for (const g of MODULE_GROUPS) {
    const items = modules
      .filter((m) => m.group === g.key)
      .filter(visible)
      .flatMap((m): NavItem[] => {
        const item: NavItem = { key: m.key, label: m.label, href: m.href, icon: m.icon as IconName };
        if (m.key === "dispatch") return [item, PLANNER_ITEM];
        return m.key === "loads" && canSeeDocumentQueue(s) ? [item, DOCUMENTS_ITEM] : [item];
      });
    if (g.key === "fleet" && items.some((i) => i.key === "trucks")) items.unshift(FLEET_ITEM);
    if (g.key === "backOffice" && canSeeFiles(s)) items.push(FILES_ITEM);
    if (items.length > 0) groups.push({ key: g.key, label: g.label, items });
  }
  if (s.isPlatformAdmin) {
    groups.push({
      key: "platform",
      label: "Platform",
      items: [
        { key: "platform", label: "Rooms", href: "/platform/rooms", icon: "building" },
        { key: "platform-settings", label: "Platform settings", href: "/platform/settings", icon: "settings" },
      ],
    });
  }
  const settings: NavItem = { key: "settings", label: "Settings", href: "/settings/profile", icon: "settings" };
  groups.push({ key: "settings", label: "Settings", items: importSectionsFor(s).length > 0 ? [settings, IMPORT_ITEM] : [settings] });
  return groups;
}

/**
 * The item the sidebar marks as the current page: the one whose href is the
 * longest match of `pathname` (the path itself or a page under it), so
 * /loads/documents is Unconfirmed uploads and not also Loads. Settings covers
 * every /settings/ page. Null when nothing matches.
 */
export function activeNavKey(groups: readonly NavGroup[], pathname: string): NavItem["key"] | null {
  let best: NavItem | null = null;
  for (const item of groups.flatMap((g) => g.items)) {
    const match = pathname === item.href || pathname.startsWith(`${item.href}/`) || (item.key === "settings" && pathname.startsWith("/settings/"));
    if (match && (!best || item.href.length > best.href.length)) best = item;
  }
  return best?.key ?? null;
}

/**
 * The top bar's neutral "Platform admin view" pill: a platform admin inside a
 * room he is not a member of (the session has the room but no member row).
 * Inside a room where he is also a member, or with no room, no pill.
 */
export function isPlatformView(s: Pick<SessionContext, "isPlatformAdmin" | "organization" | "member">): boolean {
  return s.isPlatformAdmin && s.organization !== null && s.member === null;
}

/**
 * Pages that open with the rail when the user has not chosen a menu mode. None:
 * the live map used to, and the owner read the menu folding by itself as a
 * fault (2026-11-16). The menu changes only when the user folds it.
 */
const RAIL_BY_DEFAULT: readonly string[] = [];

/**
 * The sidebar mode for `pathname`: the saved cookie ("full" or "rail") wins;
 * without one (or with an unknown value) every page gets the full menu.
 */
export function navModeFor(pathname: string, cookie: string | undefined): "full" | "rail" {
  const saved = parseNavMode(cookie);
  if (saved) return saved;
  return RAIL_BY_DEFAULT.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ? "rail" : "full";
}

/**
 * The phone's bottom tab bar (docs/mobile.md): up to four destinations, the first the
 * session may open in this order of preference; "Menu" (the /menu page) always follows
 * them and holds every item of the sidebar. A session with none of these has only Menu.
 */
export const PHONE_TAB_ORDER: readonly NavItem["key"][] = ["loads", "dispatch", "planner", "accounting", "drivers", "trucks"];
export const PHONE_TAB_COUNT = 4;
/** The phone's full-screen menu. */
export const MENU_HREF = "/menu";

/** The tab bar's items for these menu groups (navFor), in PHONE_TAB_ORDER, at most PHONE_TAB_COUNT. */
export function phoneTabs(groups: readonly NavGroup[]): NavItem[] {
  const items = groups.flatMap((g) => g.items);
  return PHONE_TAB_ORDER.map((k) => items.find((i) => i.key === k)).filter((i): i is NavItem => i !== undefined).slice(0, PHONE_TAB_COUNT);
}

/**
 * The tab marked as current on `pathname`: the tab whose item is the sidebar's current one
 * (activeNavKey, so /loads/documents is not Loads), else "menu" — the page lives in the menu
 * (the menu page itself, or any page that has no tab of its own).
 */
export function activePhoneTab(groups: readonly NavGroup[], pathname: string): NavItem["key"] | "menu" {
  const key = activeNavKey(groups, pathname);
  return phoneTabs(groups).some((t) => t.key === key) ? (key as NavItem["key"]) : "menu";
}
