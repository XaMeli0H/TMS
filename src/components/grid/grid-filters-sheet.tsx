"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Dialog, DIALOG_FOOTER_PHONE } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { FIELD_CLASS } from "@/components/ui/input";
import { activeFilterCount, isCustomSort } from "@/lib/grid/phone";
import { emptyFilters, gridHref, hasActiveFilters } from "@/lib/grid/url-state";
import type { FilterDef, GridSchema, GridState } from "@/lib/grid/types";

export interface SortOption {
  key: string;
  header: string;
}

const LEGEND = "m-0 mb-1.5 p-0 text-label uppercase tracking-[.06em] text-muted";
const ROW = "flex min-h-11 w-full items-center gap-3 rounded-control px-2 text-left text-text active:bg-hover";

/**
 * The phone's "Filters" button and its sheet (docs/mobile.md): every filter of the list, the sort,
 * and the list's tools (Columns, Export) in one bottom sheet; the button carries the number of
 * filters in use. Each change applies at once (the list behind updates, the sheet stays open), as
 * the desktop bar does. The button is hidden from 768px up, where the bar shows the same controls.
 */
export function GridFiltersSheet({
  pathname,
  schema,
  state,
  filters,
  sortOptions,
  onSubmit,
  children,
}: {
  pathname: string;
  schema: GridSchema;
  state: GridState;
  filters: FilterDef[];
  sortOptions: SortOption[];
  /** The bar's own submit (text and date filters), so both apply them the same way. */
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const count = activeFilterCount(filters, state);
  const sortId = useId();
  const go = (patch: Partial<GridState>) => router.replace(gridHref(pathname, schema, state, patch), { scroll: false });
  const sortValue = state.sort ? state.sort.key : "";
  const custom = isCustomSort(schema, state);
  const submitOnBlur = (e: { currentTarget: HTMLInputElement }) => {
    const el = e.currentTarget;
    if (el.value.trim() !== el.defaultValue) el.form?.requestSubmit();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={count > 0 ? `Filters, ${count} in use` : "Filters"}
        className={cx(buttonClass("secondary", "md", "flex-none gap-1.5 px-3"), "md:hidden")}
      >
        <Icon name="filter" />
        Filters
        {count > 0 ? (
          <span aria-hidden="true" className="num inline-flex min-w-5 items-center justify-center rounded-pill bg-btn-bg px-1.5 text-label font-semibold leading-5 text-btn-fg">
            {count}
          </span>
        ) : null}
      </button>
      {open ? (
        <Dialog open title="Filters" onClose={() => setOpen(false)} sheet="auto">
          <div className="flex flex-col gap-5">
            {sortOptions.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor={sortId} className={LEGEND}>
                  Sort
                </label>
                <div className="flex gap-2">
                  <span className="relative block min-w-0 flex-1">
                    <select
                      id={sortId}
                      value={sortValue}
                      onChange={(e) => {
                        const key = e.target.value;
                        go({ sort: key ? { key, dir: state.sort?.key === key ? state.sort.dir : "asc" } : schema.defaultSort ? { ...schema.defaultSort } : null });
                      }}
                      className={cx(FIELD_CLASS, "appearance-none pr-8")}
                    >
                      {!state.sort || !schema.defaultSort ? <option value="">Default order</option> : null}
                      {sortOptions.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.header}
                          {schema.defaultSort?.key === o.key ? " (default)" : ""}
                        </option>
                      ))}
                    </select>
                    <Icon name="chevron-down" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
                  </span>
                  {state.sort ? (
                    <div role="group" aria-label="Direction" className="flex flex-none overflow-hidden rounded-control border border-line">
                      {(["asc", "desc"] as const).map((dir) => (
                        <button
                          key={dir}
                          type="button"
                          aria-pressed={state.sort?.dir === dir}
                          onClick={() => state.sort && go({ sort: { key: state.sort.key, dir } })}
                          className={cx("min-h-11 px-3", state.sort?.dir === dir ? "bg-hover font-semibold text-text" : "text-muted")}
                        >
                          {dir === "asc" ? "Ascending" : "Descending"}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                {custom && schema.defaultSort ? (
                  <button type="button" onClick={() => go({ sort: { ...schema.defaultSort! } })} className="self-start rounded-small px-0 py-1 text-muted underline">
                    Back to the default order
                  </button>
                ) : null}
              </div>
            ) : null}

            {filters
              .filter((f) => f.type === "enum")
              .map((f) => {
                if (f.type !== "enum") return null;
                const chosen = state.filters.enums[f.key] ?? [];
                return (
                  <fieldset key={f.key} className="m-0 flex flex-col border-0 p-0">
                    <legend className={LEGEND}>{f.label}</legend>
                    <div className="flex flex-col">
                      {f.options.map((o) => {
                        const on = chosen.includes(o.value);
                        const values = on ? chosen.filter((v) => v !== o.value) : [...chosen, o.value];
                        return (
                          <Link
                            key={o.value}
                            href={gridHref(pathname, schema, state, { filters: { ...state.filters, enums: { ...state.filters.enums, [f.key]: values } } })}
                            replace
                            scroll={false}
                            className={ROW}
                          >
                            <span className={cx("inline-flex size-5 flex-none items-center justify-center rounded-[5px] border border-line", on && "border-btn-bg bg-btn-bg text-btn-fg")}>
                              {on ? <Icon name="check" className="size-3.5" /> : null}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{o.label}</span>
                            <span className="sr-only">{on ? "selected" : "not selected"}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}

            {filters.some((f) => f.type !== "enum") ? (
              <form action={pathname} method="get" onSubmit={onSubmit} className="flex flex-col gap-4">
                {/* The search box is outside the sheet: its value goes along so a filter never clears it. */}
                <input type="hidden" name="q" value={state.q} />
                {filters.map((f) => {
                  if (f.type === "text") {
                    return (
                      <label key={f.key} className="flex flex-col gap-1.5">
                        <span className={LEGEND}>{f.label}</span>
                        <input
                          key={`${f.key}${state.filters.texts[f.key] ?? ""}`}
                          type="text"
                          name={`f.${f.key}`}
                          defaultValue={state.filters.texts[f.key] ?? ""}
                          maxLength={100}
                          enterKeyHint="done"
                          onBlur={submitOnBlur}
                          className={FIELD_CLASS}
                        />
                      </label>
                    );
                  }
                  if (f.type === "date") {
                    const range = state.filters.dates[f.key];
                    const apply = (e: { currentTarget: HTMLInputElement }) => e.currentTarget.form?.requestSubmit();
                    return (
                      <fieldset key={f.key} className="m-0 flex flex-col border-0 p-0">
                        <legend className={LEGEND}>{f.label}</legend>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex min-w-0 flex-col gap-1 text-secondary text-muted">
                            From
                            <input key={`f${range?.from}`} type="date" name={`f.${f.key}.from`} defaultValue={range?.from ?? ""} onChange={apply} className={FIELD_CLASS} />
                          </label>
                          <label className="flex min-w-0 flex-col gap-1 text-secondary text-muted">
                            To
                            <input key={`t${range?.to}`} type="date" name={`f.${f.key}.to`} defaultValue={range?.to ?? ""} onChange={apply} className={FIELD_CLASS} />
                          </label>
                        </div>
                      </fieldset>
                    );
                  }
                  return null;
                })}
                <button type="submit" className="sr-only">
                  Apply
                </button>
              </form>
            ) : null}

            {children ? (
              <div className="flex flex-col gap-1.5">
                <span className={LEGEND}>Table</span>
                <div className="flex flex-wrap items-center gap-2 [&_summary]:inline-flex [&_summary]:min-h-11 [&_summary]:items-center [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">{children}</div>
              </div>
            ) : null}

            <div className={cx("flex gap-2", DIALOG_FOOTER_PHONE)}>
              {hasActiveFilters(state) ? (
                <Link href={gridHref(pathname, schema, state, { filters: emptyFilters(), q: "" })} replace scroll={false} className={buttonClass("secondary")}>
                  Clear all
                </Link>
              ) : null}
              <button type="button" onClick={() => setOpen(false)} className={buttonClass("primary")}>
                Show results
              </button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
