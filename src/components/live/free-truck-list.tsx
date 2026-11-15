"use client";

import Link from "next/link";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import type { TruckListItem } from "@/lib/dispatch/live-model";
import { asOfText } from "./risk-list";

/**
 * The side panel on the Free trucks layer (fix wave C-4) and, titled "All
 * trucks", on the All trucks layer: every truck with its unit number, its
 * driver, where it is and as of when; each a link (`?truck=`) that centres
 * the map on it and marks it. ↑/↓ (and Home/End) move between items, as in
 * the risk list. The rows scroll inside the panel.
 */
export function TruckList({
  title = "Free trucks",
  empty = "No free trucks right now.",
  noDriver,
  trucks,
  hrefFor,
  selectedId,
  tz,
}: {
  title?: string;
  /** Said when the list is empty. */
  empty?: string;
  /** Said in place of the driver's name for a truck without one ("No driver"); nothing when absent. */
  noDriver?: string;
  trucks: TruckListItem[];
  hrefFor: Record<string, string>;
  selectedId: string | null;
  tz: string;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const links = Array.from(root.current?.querySelectorAll<HTMLAnchorElement>("a[data-free-truck]") ?? []);
    const at = links.indexOf(e.target as HTMLAnchorElement);
    if (at < 0 || links.length === 0) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : Math.min(links.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
    links[next].focus();
  };

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-col overflow-hidden border-r border-line">
      <div className="flex items-center px-3.5 pt-3 pb-1.5">
        <h2 className="m-0 text-[13.5px] font-[650] text-text">{`${title} (${trucks.length})`}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {trucks.length === 0 ? <p className="m-0 px-3.5 py-6 text-text2">{empty}</p> : null}
        <ul className="m-0 list-none p-0">
          {trucks.map((t) => {
            const on = t.truckId === selectedId;
            const where = t.locatedAt ? [t.location, asOfText(t.locatedAt, tz)].filter(Boolean).join(" · ") : "No position yet";
            return (
              <li key={t.truckId}>
                <Link
                  data-free-truck
                  href={hrefFor[t.truckId] ?? "#"}
                  scroll={false}
                  aria-current={on ? "true" : undefined}
                  className={cx("grid gap-y-0.5 border-l-2 px-3.5 py-2 text-text no-underline hover:bg-hover", on ? "border-selbar bg-sel" : "border-transparent")}
                >
                  <span className="truncate">
                    <span className="num font-semibold">{t.unit}</span>
                    {t.driverName ? <span className="text-text2">{` · ${t.driverName}`}</span> : noDriver ? <span className="text-text2">{` · ${noDriver}`}</span> : null}
                  </span>
                  <span className="num truncate text-secondary text-muted">{where}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
