"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { cx } from "@/components/ui/cx";
import { activePhoneTab, MENU_HREF, phoneTabs, type NavGroup } from "@/lib/shell/nav";
import { NavIcon } from "./nav-icon";
import { markShellReady } from "./shell-history";

/**
 * The phone's bottom tab bar (docs/mobile.md): up to four destinations the session may open
 * (phoneTabs) and Menu, labels always shown. Part of the shell's layout flow under <main>, not
 * fixed, so only the page scrolls; it keeps clear of the home indicator (safe area). Hidden from
 * 768px up, where the sidebar is the menu: there it is display:none and takes no space.
 */
export function TabBar({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  const tabs = phoneTabs(groups);
  const active = activePhoneTab(groups, pathname);
  useEffect(markShellReady, []);
  const items = [...tabs.map((t) => ({ key: t.key, label: t.label, href: t.href, icon: t.icon })), { key: "menu" as const, label: "Menu", href: MENU_HREF, icon: "menu" as const }];
  return (
    <nav aria-label="Main" className="flex flex-none border-t border-line bg-panel pb-safe md:hidden">
      {items.map((t) => {
        const on = t.key === active;
        // Menu is "the page" only on /menu; on a page that lives in the menu it is marked, not current.
        const current = on && (t.key !== "menu" || pathname === MENU_HREF);
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={current ? "page" : undefined}
            data-active={on || undefined}
            className={cx(
              "flex min-h-[54px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] px-0.5 pt-1.5 pb-1 text-[11px] leading-tight [-webkit-tap-highlight-color:transparent]",
              // Tapped, its page on the way (NavIcon): lit like the active tab, without the bold label.
              "has-[[data-pending]]:text-text",
              on ? "font-semibold text-text" : "text-muted active:text-text",
            )}
          >
            <span className={cx("inline-flex h-7 w-12 items-center justify-center rounded-pill transition-colors duration-100 has-[[data-pending]]:bg-hover", on && "bg-hover")}>
              <NavIcon name={t.icon} className="size-[18px]" />
            </span>
            <span className="max-w-full truncate">{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
