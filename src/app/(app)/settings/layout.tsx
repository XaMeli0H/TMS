import type { ReactNode } from "react";
import { TopBar } from "@/components/shell/top-bar";
import { requireSession } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/session";
import { SettingsAction, SettingsNav } from "./settings-nav";

/**
 * Settings: one top bar and a small section strip for every settings page.
 * Profile shows for everyone, Company for every member of a room (none
 * without a room), Team, Fleet lists, Accounting and Telematics for room
 * admins (the admin module); each page still runs its own guard.
 */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const s = await requireSession();
  const inRoom = s.organization !== null;
  return (
    <>
      <TopBar title="Settings" action={<SettingsAction canInvite={inRoom && hasModuleAccess(s, "admin", "edit")} />} />
      <SettingsNav showAdmin={inRoom && hasModuleAccess(s, "admin")} inRoom={inRoom} />
      {children}
    </>
  );
}
