"use client";

import Link from "next/link";
import { unstable_rethrow, usePathname } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { cx } from "@/components/ui/cx";
import { COLOR_EASE } from "@/components/ui/motion";
import { Icon } from "@/components/ui/icon";
import { errorCode } from "@/lib/actions/action-error";
import { setNavMode } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import { activeNavKey, navModeFor, type NavGroup } from "@/lib/shell/nav";
import type { ThemeChoice } from "@/lib/theme/theme";
import { NavIcon } from "./nav-icon";
import { RoomSwitcher, type RoomChoice } from "./room-switcher";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu } from "./user-menu";

/**
 * The mockup's `.nav` (a plain wrapper: its <nav> is the landmark; the detail panel is the page's only <aside>): 192px full or 56px rail. The mode is a cookie written by
 * setNavMode; the server renders the saved mode, and a toggle shows the new one
 * at once while the cookie is written.
 */
export function Sidebar({
  groups,
  navMode,
  navCookie,
  theme,
  user,
  room,
  rooms,
}: {
  groups: NavGroup[];
  navMode: "full" | "rail";
  /**
   * The saved mode cookie (null: none). When given, the mode follows the path
   * on client-side navigation too (the layout does not re-render then): the
   * full menu unless the user chose the rail.
   */
  navCookie?: string | null;
  /** The saved theme choice; only the first paint of the theme button uses it. */
  theme?: ThemeChoice;
  user: { name: string; email: string };
  room: RoomChoice | null;
  /** Rooms to switch between; the switcher shows only when there is somewhere else to go. */
  rooms: RoomChoice[];
}) {
  const pathname = usePathname();
  const routeMode = navCookie === undefined ? navMode : navModeFor(pathname, navCookie ?? undefined);
  const [mode, setMode] = useOptimistic(routeMode);
  const [, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const rail = mode === "rail";
  const canSwitch = rooms.some((r) => r.id !== room?.id);
  const activeKey = activeNavKey(groups, pathname);

  const toggle = () => {
    const next = rail ? "full" : "rail";
    setError(null);
    start(async () => {
      setMode(next);
      try {
        await setNavMode(next);
      } catch (e) {
        // The optimistic mode falls back on its own when the transition ends.
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "b") return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div
      data-nav={mode}
      className={cx(
        // Phone: no sidebar; the tab bar and the Menu page take its place (docs/mobile.md).
        "group/nav flex flex-col gap-px overflow-hidden border-r border-line bg-panel px-2 py-3 max-md:hidden",
        rail ? "w-[56px]" : "w-[192px]",
        // The menu folds and unfolds, the page beside it follows.
        "motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out",
      )}
    >
      <div className="flex items-center justify-between pb-2 pl-2.5 group-data-[nav=rail]/nav:justify-center group-data-[nav=rail]/nav:pl-0">
        <span className="whitespace-nowrap text-[15px] font-bold tracking-[-.02em] group-data-[nav=rail]/nav:hidden">TMS</span>
        <button
          type="button"
          onClick={toggle}
          aria-label={rail ? "Expand menu" : "Collapse menu"}
          title={rail ? "Expand menu" : "Collapse menu"}
          aria-expanded={!rail}
          className="inline-flex flex-none rounded-small border-0 bg-transparent p-1.5 text-text2 hover:bg-hover hover:text-text"
        >
          <Icon name="sidebar" />
        </button>
      </div>
      {canSwitch ? <RoomSwitcher current={room} rooms={rooms} /> : null}

      <nav aria-label="Main" className="flex flex-col gap-px">
        {/* activeKey: the item whose page this is (the longest matching href, so /loads/documents is not also Loads). */}
        {groups.map((g) => (
          <div key={g.key} role="group" aria-label={g.label} className="flex flex-col gap-px">
            <div
              aria-hidden="true"
              className="whitespace-nowrap px-2.5 pt-3 pb-1 text-label uppercase tracking-[.06em] text-muted group-data-[nav=rail]/nav:mx-2.5 group-data-[nav=rail]/nav:my-[7px] group-data-[nav=rail]/nav:h-px group-data-[nav=rail]/nav:bg-line group-data-[nav=rail]/nav:p-0 group-data-[nav=rail]/nav:text-[0px]"
            >
              {g.label}
            </div>
            {g.items.map((item) => {
              const on = item.key === activeKey;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={on ? "page" : undefined}
                  title={rail ? item.label : undefined}
                  aria-label={rail ? item.label : undefined}
                  className={cx(
                    "flex items-center gap-2.5 whitespace-nowrap rounded-control px-2.5 py-1.5 hover:bg-hover hover:text-text",
                    COLOR_EASE,
                    "group-data-[nav=rail]/nav:justify-center group-data-[nav=rail]/nav:px-0 group-data-[nav=rail]/nav:py-[9px]",
                    // Clicked, its page on the way (NavIcon): the current item's background, also for a tap and the keyboard.
                    "has-[[data-pending]]:bg-hover",
                    // One text colour per state: with both text-text2 and text-text on the element, the stylesheet order decides, not this list.
                    on ? "bg-hover font-semibold text-text" : "text-text2",
                  )}
                >
                  <NavIcon name={item.icon} />
                  <span className="group-data-[nav=rail]/nav:hidden">{item.label}</span>
                  {item.count !== undefined ? <span className="num ml-auto font-normal text-muted group-data-[nav=rail]/nav:hidden">{item.count}</span> : null}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {error ? (
        <p role="alert" className="m-0 mt-auto px-2.5 pb-1 text-secondary text-bad group-data-[nav=rail]/nav:sr-only">
          {error}
        </p>
      ) : null}
      <div
        className={cx(
          "flex items-center gap-1 border-t border-line pt-2.5 pr-0.5 pb-0.5 pl-2.5 group-data-[nav=rail]/nav:flex-col-reverse group-data-[nav=rail]/nav:border-0 group-data-[nav=rail]/nav:p-0",
          !error && "mt-auto",
        )}
      >
        <div className="min-w-0 flex-1 group-data-[nav=rail]/nav:w-full">
          <UserMenu name={user.name} email={user.email} roomName={room?.name ?? null} />
        </div>
        <ThemeToggle theme={theme} onError={setError} />
      </div>
    </div>
  );
}
