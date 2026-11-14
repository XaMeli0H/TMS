"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Tabs } from "@/components/ui/tabs";
import { withParams } from "@/lib/shell/params";

const ITEMS = [
  { key: "profile", label: "Profile", href: "/settings/profile", admin: false },
  { key: "team", label: "Team", href: "/settings/team", admin: true },
  { key: "company", label: "Company", href: "/settings/company", admin: true },
  { key: "telematics", label: "Telematics", href: "/settings/telematics", admin: true },
];

/** Settings sections: Profile for everyone; Team, Company and Telematics for room admins (the pages guard themselves too). */
export function SettingsNav({ showAdmin }: { showAdmin: boolean }) {
  const pathname = usePathname();
  const items = ITEMS.filter((i) => showAdmin || !i.admin);
  const active = items.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))?.key ?? "profile";
  return <Tabs label="Settings sections" items={items} active={active} />;
}

/** The top bar's main action on the team screen: opens the invite dialog, keeping the list's state in the URL. */
export function SettingsAction({ canInvite }: { canInvite: boolean }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (!canInvite || pathname !== "/settings/team") return null;
  return (
    <Link href={withParams(pathname, new URLSearchParams(searchParams.toString()), { invite: "1", edit: null })} scroll={false} className={buttonClass("primary")}>
      <Icon name="plus" />
      Invite member
    </Link>
  );
}
