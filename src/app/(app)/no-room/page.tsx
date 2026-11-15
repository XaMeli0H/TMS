import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoRoom } from "@/components/shell/no-room";
import { requireSession } from "@/lib/auth/guards";
import { homePath } from "@/lib/auth/home";

export const metadata: Metadata = { title: "No company available · TMS" };

/**
 * A user with no room sees the no-room card from the layout on every URL; this
 * page renders it inside the shell for a platform admin without a room, and
 * sends anyone with a room home.
 */
export default async function NoRoomPage() {
  const s = await requireSession();
  if (s.organization) redirect(homePath(s));
  return <NoRoom email={s.email} isPlatformAdmin={s.isPlatformAdmin} inShell />;
}
