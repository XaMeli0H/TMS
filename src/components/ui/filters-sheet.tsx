"use client";

import { useState, type ReactNode } from "react";
import { buttonClass } from "./button";
import { cx } from "./cx";
import { Dialog } from "./dialog";
import { Icon } from "./icon";

/** A filter's heading in a Filters sheet ("UNIT", "SORT"). */
export const SHEET_LEGEND = "m-0 mb-1.5 p-0 text-label uppercase tracking-[.06em] text-muted";
/** A tappable choice row in a Filters sheet (a link or a button with a round check). */
export const SHEET_ROW = "flex min-h-11 w-full items-center gap-3 rounded-control px-2 text-left text-text active:bg-hover";

/**
 * The phone's "Filters" button and its bottom sheet: the one shell every list uses (docs/mobile.md,
 * "Which piece to use"). What goes inside is the caller's: the grid's GridFiltersSheet and
 * Maintenance's MaintenanceFiltersSheet put choices that apply at once; Expenses puts a GET form with
 * its own submit (styled with `DIALOG_FOOTER_PHONE` so it sticks above the keyboard), whose submit
 * loads the page anew and so closes the sheet. `children` may be a function of `close` (a "Show
 * results" button). `count` is the number of filters in use, shown on the button.
 * Hidden from 768px up, where the list's own filter bar shows the same controls.
 */
export function FiltersSheet({ count, title = "Filters", children }: { count: number; title?: string; children: ReactNode | ((close: () => void) => ReactNode) }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={count > 0 ? `${title}, ${count} in use` : title}
        className={cx(buttonClass("secondary", "md", "flex-none gap-1.5 px-3"), "md:hidden")}
      >
        <Icon name="filter" />
        {title}
        {count > 0 ? (
          <span aria-hidden="true" className="num inline-flex min-w-5 items-center justify-center rounded-pill bg-btn-bg px-1.5 text-label font-semibold leading-5 text-btn-fg">
            {count}
          </span>
        ) : null}
      </button>
      {open ? (
        <Dialog open title={title} onClose={() => setOpen(false)} sheet="auto">
          <div className="flex flex-col gap-4">{typeof children === "function" ? children(() => setOpen(false)) : children}</div>
        </Dialog>
      ) : null}
    </>
  );
}
