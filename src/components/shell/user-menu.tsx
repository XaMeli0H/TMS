"use client";

import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { signOut } from "@/lib/actions/auth";
import { Menu, MENU_ITEM } from "./menu";

/** The mockup's "who" line at the foot of the sidebar: name · room; opens settings and sign-out. */
export function UserMenu({ name, email, roomName }: { name: string; email: string; roomName: string | null }) {
  const who = roomName ? `${name} · ${roomName}` : name;
  return (
    <Menu
      placement="up"
      label={`Account: ${who}`}
      triggerClassName="flex items-center gap-2.5 rounded-small py-1 text-muted hover:text-text group-data-[nav=rail]/nav:justify-center group-data-[nav=rail]/nav:py-[9px]"
      trigger={
        <>
          <Icon name="user" className="hidden group-data-[nav=rail]/nav:block" />
          <span className="min-w-0 flex-1 truncate group-data-[nav=rail]/nav:hidden">{who}</span>
        </>
      }
    >
      <div className="flex flex-col px-2.5 pt-1.5 pb-2">
        <span className="truncate font-semibold text-text">{name}</span>
        <span className="truncate text-secondary text-muted">{email}</span>
      </div>
      <Link href="/settings/profile" className={MENU_ITEM}>
        <Icon name="settings" />
        Settings
      </Link>
      <form action={signOut}>
        <button type="submit" className={MENU_ITEM}>
          <Icon name="logout" />
          Sign out
        </button>
      </form>
    </Menu>
  );
}
