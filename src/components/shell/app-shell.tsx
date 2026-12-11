import "server-only";
import type { ReactNode } from "react";
import type { SessionContext } from "@/lib/auth/session";
import { navWithCounts } from "@/lib/shell/nav-counts";
import { createClient } from "@/lib/supabase/server";
import type { RoomChoice } from "./room-switcher";
import { PageMotion } from "./page-motion";
import { Sidebar } from "./sidebar";
import { TabBar } from "./tab-bar";

/** A platform admin may enter any room; the list is short (one row per carrier), read in one ordered page. */
const MAX_ROOMS = 200;

export async function roomChoices(s: SessionContext): Promise<RoomChoice[]> {
  // Time zone and creation day tell same-named rooms apart in the menu (decision 9).
  const own = s.memberships.map(({ organization: o }) => ({ id: o.id, name: o.name, timezone: o.timezone, createdAt: o.created_at }));
  if (!s.isPlatformAdmin) return own;
  const supabase = await createClient();
  const { data, error } = await supabase.from("organizations").select("id, name, timezone, created_at").is("archived_at", null).order("name").order("id").limit(MAX_ROOMS);
  if (error) {
    // The switcher is a convenience: without the list the admin keeps his own rooms.
    console.error("[shell] room list failed:", error.message);
    return own;
  }
  return (data as { id: string; name: string; timezone: string; created_at: string }[]).map((o) => ({ id: o.id, name: o.name, timezone: o.timezone, createdAt: o.created_at }));
}

/**
 * The approved shell (docs/design/approved-shell-loads-live.html): sidebar on the
 * left, page on the right. Each page renders its own TopBar and, when a record
 * is open, a DetailPanel.
 *
 * On a phone (narrower than 768px, docs/mobile.md) the sidebar is gone and the tab bar sits under
 * the page, in the layout flow: the shell is one column, only <main> scrolls. The safe-area padding
 * is zero on a desktop (no insets), so the desktop layout is unchanged.
 */
export async function AppShell({ session, navMode, navCookie, children }: { session: SessionContext; navMode: "full" | "rail"; navCookie?: string | null; children: ReactNode }) {
  const rooms = await roomChoices(session);
  const groups = await navWithCounts(session);
  const room = session.organization ? { id: session.organization.id, name: session.organization.name } : null;
  // relative + overflow-hidden: visually hidden labels (sr-only is absolutely positioned) deep in a long scrolling
  // table would otherwise be laid out against the page and let the whole document scroll past the shell.
  return (
    <div className="relative grid h-dvh grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden bg-bg pl-safe pr-safe text-text max-md:flex max-md:flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-40 focus:rounded-control focus:border focus:border-line focus:bg-raised focus:px-3 focus:py-2 focus:text-text focus:shadow-pop"
      >
        Skip to content
      </a>
      <Sidebar
        groups={groups}
        navMode={navMode}
        navCookie={navCookie}
        theme={session.profile.theme}
        user={{ name: session.profile.full_name || session.email, email: session.email }}
        room={room}
        rooms={rooms}
      />
      <main id="main" tabIndex={-1} className="flex min-h-0 min-w-0 flex-col focus:outline-none max-md:relative max-md:flex-1 max-md:overflow-y-auto max-md:overscroll-contain">
        {children}
      </main>
      <TabBar groups={groups} />
      <PageMotion />
    </div>
  );
}
