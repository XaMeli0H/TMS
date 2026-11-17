"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { FIELD_CLASS } from "@/components/ui/input";

/** One filter of the bar, with every choice's URL worked out on the server (maintenanceHref). */
export type SheetFilter = {
  label: string;
  value: string;
  clearHref: string;
  options: { value: string; label: string; href: string }[];
  /** A long list (the units) is a select; a short one (kind, urgency) is a list of rows. */
  long?: boolean;
};

const LEGEND =
  "m-0 mb-1.5 p-0 text-label uppercase tracking-[.06em] text-muted";
const ROW =
  "flex min-h-11 w-full items-center gap-3 rounded-control px-2 text-left text-text active:bg-hover";

/** How many of `filters` are set: the number on the Filters button. */
export function sheetFilterCount(
  filters: readonly Pick<SheetFilter, "value">[],
): number {
  return filters.filter((f) => f.value !== "").length;
}

/**
 * Maintenance's phone "Filters" button and bottom sheet (docs/mobile.md), the hand-built bar's
 * counterpart of the grid's GridFiltersSheet: Unit, Kind and Urgency, Clear all and Export. Each
 * choice applies at once (the list behind updates, the sheet stays open). Hidden from 768px up,
 * where the bar shows the same controls.
 */
export function MaintenanceFiltersSheet({
  filters,
  clearHref,
  exportHref,
}: {
  filters: SheetFilter[];
  clearHref: string;
  exportHref: string | null;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const count = sheetFilterCount(filters);
  const baseId = useId();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={count > 0 ? `Filters, ${count} in use` : "Filters"}
        className={cx(
          buttonClass("secondary", "md", "flex-none gap-1.5 px-3"),
          "md:hidden",
        )}
      >
        <Icon name="filter" />
        Filters
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="num inline-flex min-w-5 items-center justify-center rounded-pill bg-btn-bg px-1.5 text-label font-semibold leading-5 text-btn-fg"
          >
            {count}
          </span>
        ) : null}
      </button>
      {open ? (
        <Dialog
          open
          title="Filters"
          onClose={() => setOpen(false)}
          sheet="auto"
        >
          <div className="flex flex-col gap-5">
            {filters.map((f, i) =>
              f.long ? (
                <div key={f.label} className="flex flex-col gap-1.5">
                  <label htmlFor={`${baseId}-${i}`} className={LEGEND}>
                    {f.label}
                  </label>
                  <span className="relative block">
                    <select
                      id={`${baseId}-${i}`}
                      value={f.value}
                      onChange={(e) => {
                        const v = e.target.value;
                        router.replace(
                          v === ""
                            ? f.clearHref
                            : (f.options.find((o) => o.value === v)?.href ??
                                f.clearHref),
                          { scroll: false },
                        );
                      }}
                      className={cx(FIELD_CLASS, "appearance-none pr-8")}
                    >
                      <option value="">Any</option>
                      {f.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <Icon
                      name="chevron-down"
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted"
                    />
                  </span>
                </div>
              ) : (
                <fieldset
                  key={f.label}
                  className="m-0 flex flex-col border-0 p-0"
                >
                  <legend className={LEGEND}>{f.label}</legend>
                  <div className="flex flex-col">
                    {f.options.map((o) => {
                      const on = f.value === o.value;
                      return (
                        <Link
                          key={o.value}
                          href={on ? f.clearHref : o.href}
                          replace
                          scroll={false}
                          className={ROW}
                        >
                          <span
                            className={cx(
                              "inline-flex size-5 flex-none items-center justify-center rounded-full border border-line",
                              on && "border-btn-bg bg-btn-bg text-btn-fg",
                            )}
                          >
                            {on ? (
                              <Icon name="check" className="size-3.5" />
                            ) : null}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {o.label}
                          </span>
                          <span className="sr-only">
                            {on ? "selected" : "not selected"}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </fieldset>
              ),
            )}
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
              {count > 0 ? (
                <Link
                  href={clearHref}
                  replace
                  scroll={false}
                  className={buttonClass("secondary")}
                >
                  Clear all
                </Link>
              ) : null}
              {exportHref ? (
                <a
                  href={exportHref}
                  download
                  className={buttonClass("ghost", "md", "ml-auto")}
                >
                  Export
                </a>
              ) : null}
            </div>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
