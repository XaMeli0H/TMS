"use client";

import { useState, type ReactNode } from "react";
import { buttonClass } from "./button";
import { cx } from "./cx";
import { Dialog } from "./dialog";
import { Icon } from "./icon";

/**
 * The phone's "Filters" button and its bottom sheet for a list that is not a DataGrid (the grid has
 * GridFiltersSheet): the caller's filter form goes in `children` (a GET form with its own submit,
 * styled with `DIALOG_FOOTER_PHONE` so it sticks above the keyboard); submitting it loads the page anew,
 * which closes the sheet.
 * `count` is the number of filters in use, shown on the button. A "Clear filters" link belongs in the
 * form's footer beside its submit.
 * Hidden from 768px up, where the list's own filter bar shows the same controls.
 */
export function FiltersSheet({ count, title = "Filters", children }: { count: number; title?: string; children: ReactNode }) {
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
          <div className="flex flex-col gap-4">
            {children}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
