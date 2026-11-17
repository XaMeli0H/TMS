"use client";

import Link from "next/link";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { StatusDot, type StatusTone } from "@/components/ui/status-dot";
import type { LiveModel } from "@/lib/dispatch/live-model";
import { formatDayTime } from "@/lib/format/datetime";

const DOT: Record<string, StatusTone> = { late: "bad", at_risk: "warn", on_time: "ok", unknown: "idle", queued: "idle" };

/** "as of Mon 11/16 09:00": when a position was reported, in the reader's display zone (the list's footer). */
export function asOfText(iso: string, tz: string): string {
  return `as of ${formatDayTime(iso, tz)}`;
}
const BUFFER = { ok: "text-ok", warn: "text-warn", bad: "text-bad font-[650]", idle: "text-muted" } as const;
const BAR = { ok: "bg-d-ok", warn: "bg-d-warn", bad: "bg-d-bad", idle: "bg-d-idle" } as const;

/**
 * The live screen's list (the mockup's `.list`): active loads grouped by risk,
 * each a link to its card (`?id=`), the selected one marked. ↑/↓ (and
 * Home/End) move between items; Enter follows the link.
 */
export function RiskList({
  groups,
  hrefFor,
  selectedId,
  dataAt,
  tz,
}: {
  groups: LiveModel["groups"];
  hrefFor: Record<string, string>;
  selectedId: string | null;
  dataAt: string | null;
  tz: string;
}): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const empty = groups.every((g) => g.items.length === 0);
  const count = groups.reduce((n, g) => n + g.items.length, 0);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const links = Array.from(root.current?.querySelectorAll<HTMLAnchorElement>("a[data-live-item]") ?? []);
    const at = links.indexOf(e.target as HTMLAnchorElement);
    if (at < 0 || links.length === 0) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 : Math.min(links.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)));
    links[next].focus();
  };

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-col overflow-hidden border-r border-line max-md:flex-1 max-md:border-r-0">
      {/* On a phone the heading sits under the sheet's handle (live-sheet.tsx) and names the count: it is what peek shows. */}
      <div className="flex items-center px-3.5 pt-3 pb-1.5 text-[12px] text-muted max-md:px-4 max-md:pt-[22px] max-md:pb-2 max-md:text-[13px]">
        <h2 className="m-0 mr-auto text-[13.5px] font-[650] text-text max-md:text-[15px]">
          Active loads
          <span className="num font-normal text-muted md:hidden">{` · ${count}`}</span>
        </h2>
        Sorted by risk
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 max-md:overscroll-contain">
        {empty ? <p className="m-0 px-3.5 py-6 text-text2">No active loads</p> : null}
        {empty
          ? null
          : groups.map((g) => (
              <section key={g.key} aria-labelledby={`risk-${g.key}`}>
                <h3 id={`risk-${g.key}`} className="m-0 flex items-center gap-1.5 px-3.5 pt-2 pb-1 text-label font-normal uppercase tracking-[.07em] text-muted">
                  <StatusDot tone={DOT[g.key]} />
                  {`${g.label} · ${g.items.length}`}
                </h3>
                <ul className="m-0 list-none p-0">
                  {g.items.map((it) => {
                    const on = it.loadId === selectedId;
                    return (
                      <li key={it.loadId}>
                        <Link
                          data-live-item
                          href={hrefFor[it.loadId] ?? "#"}
                          scroll={false}
                          aria-current={on ? "true" : undefined}
                          className={cx(
                            "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-0.5 border-l-2 px-3.5 py-2 text-text no-underline hover:bg-hover max-md:py-2.5 max-md:active:bg-hover",
                            on ? "border-selbar bg-sel" : "border-transparent",
                          )}
                        >
                          <span className="truncate font-semibold">{it.lane}</span>
                          <span className={cx("num text-right font-[650]", BUFFER[it.buffer.tone])}>{it.buffer.text}</span>
                          {/* The load number never shrinks (OPS-4): the driver and truck, then the miles, give way with an ellipsis. */}
                          <span data-live-sub className="col-span-2 flex min-w-0 items-baseline gap-2.5 text-secondary text-muted">
                            <span className="flex min-w-0 flex-1">
                              {it.sub.startsWith(it.loadNumber) ? (
                                <>
                                  <span data-live-number className="num shrink-0 whitespace-nowrap">
                                    {it.loadNumber}
                                  </span>
                                  <span className="truncate whitespace-pre" title={it.sub}>
                                    {it.sub.slice(it.loadNumber.length)}
                                  </span>
                                </>
                              ) : (
                                <span className="truncate" title={it.sub}>
                                  {it.sub}
                                </span>
                              )}
                            </span>
                            {it.milesText || it.buffer.uncertain ? (
                              <span data-live-miles className="num min-w-0 max-w-[60%] truncate text-right" title={`${it.buffer.uncertain ? "assumed hours · " : ""}${it.milesText}`}>
                                {it.buffer.uncertain ? "assumed hours · " : ""}
                                {it.milesText}
                              </span>
                            ) : null}
                          </span>
                          <span aria-hidden="true" className="col-span-2 mt-[5px] h-[3px] overflow-hidden rounded-[2px] bg-line">
                            <span className={cx("block h-full", BAR[it.buffer.tone])} style={{ width: `${Math.round(it.progress * 100)}%` }} />
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
      </div>
      {dataAt ? <div className="num border-t border-line px-3.5 py-2 text-secondary text-muted">{`Positions ${asOfText(dataAt, tz)}`}</div> : null}
    </div>
  );
}
