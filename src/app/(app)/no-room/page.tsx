import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NoRoom } from "@/components/shell/no-room";
import { requireSession } from "@/lib/auth/guards";
import { homePath } from "@/lib/auth/home";

export const metadata: Metadata = { title: "No company available · TMS" };

/**
 * A user with no room is sent here by the layout from every URL and sees the
 * layout's no-room card; this page renders it inside the shell for a platform
 * admin without a room, and sends anyone with a room home.
 */
export default async function NoRoomPage() {
  const s = await requireSession();
  if (s.organization) redirect(homePath(s));
  return <NoRoom email={s.email} isPlatformAdmin={s.isPlatformAdmin} inShell />;
}
