import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { ReleaseNotesDialog } from "@/components/releases/release-notes-dialog";
import { NoRoom } from "@/components/shell/no-room";
import { RoomScope } from "@/components/shell/room-scope";
import { ThemeCookieSync } from "@/components/shell/theme-cookie-sync";
import { COOKIE } from "@/lib/auth/cookies";
import { requireSession } from "@/lib/auth/guards";
import { noRoomRedirect } from "@/lib/auth/home";
import { unreadReleases } from "@/lib/releases/notes";
import { navModeFor } from "@/lib/shell/nav";

/**
 * Every signed-in screen. A member gets the shell. A user with no room is
 * sent to /no-room from any URL and gets the no-room card there, except a
 * platform admin, who keeps the shell (Platform and Settings) to reach the
 * rooms. Pages still guard themselves.
 *
 * The What's new dialog comes with the shell when the person has releases they
 * have not marked as read (profiles.release_seen, read with the session's
 * profile): never on the no-room card or page; the print pages and the sign-in
 * pages are outside this layout.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const store = await cookies();
  const sync = store.get(COOKIE.theme)?.value !== session.profile.theme ? <ThemeCookieSync /> : null;
  const pathname = (await headers()).get("x-tms-pathname") ?? "";
  if (!session.organization && !session.isPlatformAdmin) {
    // A member deactivated (or a room archived) while a page was open: to /no-room, so the URL matches the card (ACC-9).
    const to = noRoomRedirect(pathname);
    if (to) redirect(to);
    return (
      <>
        {sync}
        <NoRoom email={session.email} isPlatformAdmin={false} />
      </>
    );
  }
  // The saved mode wins; without one every page opens with the full menu (x-tms-pathname is set by src/proxy.ts).
  const navCookie = store.get(COOKIE.nav)?.value;
  const navMode = navModeFor(pathname, navCookie);
  const unread = pathname === "/no-room" ? [] : unreadReleases(session.profile.release_seen ?? null);
  // Forms post the room this screen was rendered for; actions refuse another one (room_changed).
  return (
    <RoomScope roomId={session.organization?.id ?? null} zone={session.displayTimezone}>
      <AppShell session={session} navMode={navMode} navCookie={navCookie ?? null}>
        {sync}
        {children}
        {unread.length > 0 ? <ReleaseNotesDialog releases={unread} /> : null}
      </AppShell>
    </RoomScope>
  );
}
