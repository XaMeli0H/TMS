"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { INSTALL_STEPS, useInstall } from "@/components/pwa/pwa-runtime";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { signOut } from "@/lib/actions/auth";
import { activeNavKey, type NavGroup } from "@/lib/shell/nav";
import type { ThemeChoice } from "@/lib/theme/theme";
import { NavIcon } from "./nav-icon";
import { RoomSwitcher, type RoomChoice } from "./room-switcher";
import { ThemeToggle } from "./theme-toggle";

const CARD = "flex flex-col overflow-hidden rounded-panel border border-line bg-raised";
const LIST = `${CARD} divide-y divide-line`;
const ROW = "flex min-h-12 w-full items-center gap-3 border-0 bg-transparent px-4 text-left text-[15px] text-text active:bg-hover hover:bg-hover";
const LABEL = "px-1 pb-1.5 text-label uppercase tracking-[.06em] text-muted";

/**
 * The Menu screen (/menu, the tab bar's fifth item; docs/mobile.md): every item of the sidebar in
 * its groups, the person and their room (with the room switcher), the theme, Install app and Sign
 * out. Built for a phone; on a desktop it is a plain page with the same content.
 */
export function PhoneMenu({
  groups,
  user,
  room,
  rooms,
  theme,
}: {
  groups: NavGroup[];
  user: { name: string; email: string };
  room: RoomChoice | null;
  rooms: RoomChoice[];
  theme?: ThemeChoice;
}) {
  const pathname = usePathname();
  const active = activeNavKey(groups, pathname);
  const [error, setError] = useState<string | null>(null);
  const canSwitch = rooms.some((r) => r.id !== room?.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 pt-4 pb-6">
        <section aria-label="Account" className={cx(CARD, "gap-0.5 px-4 py-3")}>
          <span className="truncate text-[15px] font-semibold">{user.name}</span>
          <span className="truncate text-secondary text-muted">{user.email}</span>
          {canSwitch ? (
            <div className="-mx-2.5 mt-1.5 -mb-2 [&_summary]:min-h-11 [&_summary]:px-1.5">
              <RoomSwitcher current={room} rooms={rooms} />
            </div>
          ) : room ? (
            <span className="mt-1 truncate text-text2">{room.name}</span>
          ) : null}
        </section>

        <nav aria-label="Menu" className="flex flex-col gap-5">
        {groups.map((g) => (
          <div key={g.key} role="group" aria-label={g.label} className="flex flex-col">
            <div aria-hidden="true" className={LABEL}>
              {g.label}
            </div>
            <div className={LIST}>
              {g.items.map((item) => {
                const on = item.key === active;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-current={on ? "page" : undefined}
                    // Tapped, its page on the way (NavIcon): the row keeps its pressed look.
                    className={cx(ROW, "has-[[data-pending]]:bg-hover", on && "font-semibold")}
                  >
                    <NavIcon name={item.icon} className="size-[18px] text-text2" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.count !== undefined ? <span className="num text-muted">{item.count}</span> : null}
                    <Icon name="chevron-right" className="text-muted" />
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
        </nav>

        <section aria-label="This device" className="flex flex-col">
          <div aria-hidden="true" className={LABEL}>
            This device
          </div>
          <div className={LIST}>
            <ThemeToggle variant="row" theme={theme} onError={setError} className={ROW} />
            <InstallRow />
          </div>
          {error ? (
            <p role="alert" className="m-0 px-1 pt-1.5 text-secondary text-bad">
              {error}
            </p>
          ) : null}
        </section>

        <form action={signOut} className={CARD}>
          <button type="submit" className={cx(ROW, "text-bad")}>
            <Icon name="logout" className="size-[18px]" />
            <span className="min-w-0 flex-1">Sign out</span>
          </button>
        </form>
      </div>
    </div>
  );
}

/**
 * "Install app": the browser's own install offer where there is one (Chrome, Edge, Samsung
 * Internet), else short instructions for the platform; nothing in the installed app itself.
 */
function InstallRow() {
  const install = useInstall();
  const [shown, setShown] = useState(false);
  if (install.kind === "hidden") return null;
  if (install.kind === "prompt") {
    return (
      <button type="button" onClick={() => void install.prompt()} className={ROW}>
        <Icon name="download" className="size-[18px] text-text2" />
        <span className="min-w-0 flex-1">Install app</span>
      </button>
    );
  }
  return (
    <div>
      <button type="button" aria-expanded={shown} onClick={() => setShown((v) => !v)} className={ROW}>
        <Icon name="download" className="size-[18px] text-text2" />
        <span className="min-w-0 flex-1">Install app</span>
        <Icon name="chevron-down" className={cx("text-muted", shown && "rotate-180")} />
      </button>
      {shown ? <p className="m-0 px-4 pb-3 pl-[46px] text-text2">{INSTALL_STEPS[install.platform]}</p> : null}
    </div>
  );
}
