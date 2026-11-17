"use client";

import Link from "next/link";
import { useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";

export type SortChoice = { key: string; label: string; href: string; on: boolean };

const LEGEND = "m-0 mb-1.5 p-0 text-label uppercase tracking-[.06em] text-muted";
const ROW = "flex min-h-11 w-full items-center gap-3 rounded-control px-2 text-left text-text active:bg-hover";

/**
 * The phone's "Sort by" for the breakdown (docs/mobile.md): its column headers are not on the cards,
 * so the order is chosen here, a bottom sheet of links (each a URL, as the headers are), the
 * direction beside. Hidden from 768px up, where the headers sort.
 */
export function SortSheet({ current, choices, directions }: { current: string; choices: SortChoice[]; directions: SortChoice[] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={cx(buttonClass("secondary", "md", "gap-1.5 px-3"), "md:hidden")}>
        <Icon name="chevron-down" />
        <span>
          Sort by <span className="font-normal text-text2">{current}</span>
        </span>
      </button>
      {open ? (
        <Dialog open title="Sort by" onClose={close} sheet="auto">
          <div className="flex flex-col gap-4">
            <nav aria-label="Sort by" className="flex flex-col">
              {choices.map((c) => (
                <Link key={c.key} href={c.href} replace scroll={false} onClick={close} aria-current={c.on ? "true" : undefined} className={cx(ROW, c.on && "font-semibold")}>
                  <span className="inline-flex size-5 flex-none items-center justify-center">{c.on ? <Icon name="check" className="size-4" /> : null}</span>
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                </Link>
              ))}
            </nav>
            <div className="flex flex-col">
              <span className={LEGEND}>Direction</span>
              <div role="group" aria-label="Direction" className="flex overflow-hidden rounded-control border border-line">
                {directions.map((d) => (
                  <Link
                    key={d.key}
                    href={d.href}
                    replace
                    scroll={false}
                    onClick={close}
                    aria-current={d.on ? "true" : undefined}
                    className={cx("flex min-h-11 flex-1 items-center justify-center", d.on ? "bg-hover font-semibold text-text" : "text-muted")}
                  >
                    {d.label}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
