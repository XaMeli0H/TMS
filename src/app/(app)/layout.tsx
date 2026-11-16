import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { NoRoom } from "@/components/shell/no-room";
import { RoomScope } from "@/components/shell/room-scope";
import { ThemeCookieSync } from "@/components/shell/theme-cookie-sync";
import { COOKIE } from "@/lib/auth/cookies";
import { requireSession } from "@/lib/auth/guards";
import { navModeFor } from "@/lib/shell/nav";

/**
 * Every signed-in screen. A member gets the shell. A user with no room gets
 * the no-room page whatever the URL, except a platform admin, who keeps the
 * shell (Platform and Settings) to reach the rooms. Pages still guard themselves.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const store = await cookies();
  const sync = store.get(COOKIE.theme)?.value !== session.profile.theme ? <ThemeCookieSync /> : null;
  if (!session.organization && !session.isPlatformAdmin) {
    return (
      <>
        {sync}
        <NoRoom email={session.email} isPlatformAdmin={false} />
      </>
    );
  }
  // The saved mode wins; without one every page opens with the full menu (x-tms-pathname is set by src/proxy.ts).
  const navCookie = store.get(COOKIE.nav)?.value;
  const navMode = navModeFor((await headers()).get("x-tms-pathname") ?? "", navCookie);
  // Forms post the room this screen was rendered for; actions refuse another one (room_changed).
  return (
    <RoomScope roomId={session.organization?.id ?? null}>
      <AppShell session={session} navMode={navMode} navCookie={navCookie ?? null}>
        {sync}
        {children}
      </AppShell>
    </RoomScope>
  );
}
