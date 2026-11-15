"use client";

import Link from "next/link";
import { Menu, MENU_ITEM } from "@/components/shell/menu";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { FILTER_CHIP, FILTER_GHOST } from "./filter-chip";

export type ChoiceOption = { value: string; label: string; href: string };

/**
 * A one-of filter in the list toolbar, drawn like the grid's filter chips
 * (GridFilters): a dashed chip while nothing is chosen, a solid one with the
 * choice ("Unit: Truck 1031") once it is. The options are links (the URL
 * holds the filter, so it works without JavaScript); `clearHref` drops the
 * choice. Long option lists scroll inside the menu.
 */
export function ChoiceFilter({ label, options, value, clearHref }: { label: string; options: ChoiceOption[]; value: string; clearHref: string }) {
  const chosen = options.find((o) => o.value === value) ?? null;
  return (
    <span className="inline-flex items-center gap-1">
      <Menu
        label={`${label} filter`}
        placement="down"
        trigger={
          <span className={chosen ? FILTER_CHIP : FILTER_GHOST}>
            {chosen ? (
              <span>
                {label}: <b className="font-semibold">{chosen.label}</b>
              </span>
            ) : (
              label
            )}
            <Icon name="chevron-down" className="size-3" />
          </span>
        }
      >
        <div className="flex max-h-[320px] flex-col gap-px overflow-y-auto">
          {options.map((o) => {
            const on = o.value === value;
            return (
              <Link key={o.value} href={on ? clearHref : o.href} scroll={false} className={MENU_ITEM}>
                <span className={cx("inline-flex size-3.5 flex-none items-center justify-center rounded-full border border-line", on && "border-btn-bg bg-btn-bg text-btn-fg")}>
                  {on ? <Icon name="check" className="size-3" /> : null}
                </span>
                <span>{o.label}</span>
                <span className="sr-only">{on ? "selected" : "not selected"}</span>
              </Link>
            );
          })}
        </div>
      </Menu>
      {chosen ? (
        <Link href={clearHref} scroll={false} aria-label={`Clear ${label} filter`} className="inline-flex rounded-small text-muted hover:text-text">
          <Icon name="x" className="size-3" />
        </Link>
      ) : null}
    </span>
  );
}
