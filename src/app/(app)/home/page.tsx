import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AttentionBoard } from "@/components/home/attention-board";
import { TopBar } from "@/components/shell/top-bar";
import { requireSession } from "@/lib/auth/guards";
import { homePath } from "@/lib/auth/home";
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { OrgSessionContext } from "@/lib/auth/session";
import { hasAttention, HOME_HREF } from "@/lib/home/access";
import { getAttention } from "@/lib/home/queries";

export const metadata: Metadata = { title: "Home · TMS" };

/**
 * "What needs attention today" (colleague point 13): the room's state now, in
 * groups, each with its number and its first rows. A person sees the groups of
 * the modules they may view, so the page has no module of its own: it asks for
 * a session, a room and at least one module with a group (hasAttention), and
 * sends anyone else where they start (homePath, which is this page only for
 * those people). Nothing here is saved, and "Needs attention" stays the
 * person's own notices.
 */
export default async function HomePage() {
  const s = await requireSession();
  if (!s.organization) redirect("/no-room");
  if (!hasAttention((m) => hasModuleAccess(s, m, "view"))) {
    const to = homePath(s);
    redirect(to === HOME_HREF ? "/settings/profile" : to);
  }
  const groups = await getAttention(s as OrgSessionContext);
  return (
    <>
      <TopBar title="Home" />
      <div className="min-h-0 flex-1 overflow-auto">
        <h2 className="m-0 px-[18px] pt-4 text-sm font-[650] text-text max-md:px-4">
          What needs attention today
        </h2>
        <AttentionBoard groups={groups} />
      </div>
    </>
  );
}
