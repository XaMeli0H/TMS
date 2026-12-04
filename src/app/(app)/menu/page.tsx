import type { Metadata } from "next";
import { roomChoices } from "@/components/shell/app-shell";
import { PhoneMenu } from "@/components/shell/phone-menu";
import { TopBar } from "@/components/shell/top-bar";
import { requireSession } from "@/lib/auth/guards";
import { navWithCounts } from "@/lib/shell/nav-counts";

export const metadata: Metadata = { title: "Menu · TMS" };

/**
 * The phone's Menu (the tab bar's last item, docs/mobile.md): everything the sidebar holds, for the
 * session's rights (navWithCounts), plus the room switcher, the theme, Install app and Sign out. Reads no
 * room data beyond the shell's own lists, so a session is the only guard it needs.
 */
export default async function MenuPage() {
  const session = await requireSession();
  const rooms = await roomChoices(session);
  const room = session.organization ? { id: session.organization.id, name: session.organization.name } : null;
  return (
    <>
      <TopBar title="Menu" />
      <PhoneMenu
        groups={await navWithCounts(session)}
        user={{ name: session.profile.full_name || session.email, email: session.email }}
        room={room}
        rooms={rooms}
        theme={session.profile.theme}
      />
    </>
  );
}
