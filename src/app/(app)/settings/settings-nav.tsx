"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Tabs } from "@/components/ui/tabs";
import { withParams } from "@/lib/shell/params";
import { SETTINGS_SECTIONS } from "./sections";

/**
 * Settings sections: Profile for everyone; Company for every member of a room (`inRoom`: it is the room's
 * page, read-only without admin edit); Team, Fleet lists, Accounting and Telematics for room admins
 * (`showAdmin`). The pages guard themselves too.
 */
export function SettingsNav({ showAdmin, inRoom }: { showAdmin: boolean; inRoom: boolean }) {
  const pathname = usePathname();
  const items = SETTINGS_SECTIONS.filter((i) => (i.admin ? showAdmin : i.key !== "company" || inRoom));
  const active = items.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))?.key ?? "profile";
  return <Tabs label="Settings sections" items={items} active={active} />;
}

/** The top bar's main action on the team screen: opens the invite dialog, keeping the list's state in the URL. */
export function SettingsAction({ canInvite }: { canInvite: boolean }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (!canInvite || pathname !== "/settings/team") return null;
  return (
    // Phone (docs/mobile.md): "+ Invite", named in full.
    <Link
      href={withParams(pathname, new URLSearchParams(searchParams.toString()), { invite: "1", edit: null })}
      scroll={false}
      aria-label="Invite member"
      className={buttonClass("primary", "md", "max-md:gap-1 max-md:px-3")}
    >
      <Icon name="plus" />
      <span className="max-md:hidden">Invite member</span>
      <span className="md:hidden">Invite</span>
    </Link>
  );
}
