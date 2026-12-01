"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent, ReactNode } from "react";
import { Menu, MENU_ITEM } from "@/components/shell/menu";
import { cx } from "@/components/ui/cx";
import { FIELD_CLASS } from "@/components/ui/input";
import { Icon } from "@/components/ui/icon";
import { dateRangeText, emptyFilters, gridHref, hasActiveFilters } from "@/lib/grid/url-state";
import type { FilterDef, GridSchema, GridState } from "@/lib/grid/types";
import { FILTER_CHIP, FILTER_GHOST } from "./filter-chip";
import { GridFiltersSheet, type SortOption } from "./grid-filters-sheet";
import { DateField } from "@/components/ui/date-field";

const CHIP = FILTER_CHIP;
const GHOST = FILTER_GHOST;
const SMALL_FIELD = cx(FIELD_CLASS, "py-1");
function withoutFilter(f: GridState["filters"], key: string): GridState["filters"] {
  const enums = { ...f.enums };
  const texts = { ...f.texts };
  const dates = { ...f.dates };
  delete enums[key];
  delete texts[key];
  delete dates[key];
  return { enums, texts, dates };
}

type Range = { from: string | null; to: string | null };

function chipText(f: FilterDef, filters: GridState["filters"]): string {
  if (f.type === "enum") return (filters.enums[f.key] ?? []).map((v) => (f.options.find((o) => o.value === v) ?? f.hiddenOptions?.find((o) => o.value === v))?.label ?? v).join(", ");
  if (f.type === "text") return filters.texts[f.key] ?? "";
  // The product's date format; the URL keeps ISO (R-6).
  return dateRangeText(filters.dates[f.key]);
}

/** Two plain date inputs of the filter bar's form: they submit as `f.<key>.from` / `f.<key>.to` with or without JavaScript. */
function DateFilter({ def, range }: { def: FilterDef; range: Range | undefined }) {
  const apply = (e: { currentTarget: HTMLInputElement }) => e.currentTarget.form?.requestSubmit();
  return (
    <span className="inline-flex items-center gap-1 text-muted max-md:hidden">
      <span>{def.label}</span>
      <DateField key={`f${range?.from}`} name={`f.${def.key}.from`} aria-label={`${def.label} from`} defaultValue={range?.from ?? ""} onChange={apply} className="py-1" wrapperClassName="w-36" />
      <span aria-hidden="true">–</span>
      <DateField key={`t${range?.to}`} name={`f.${def.key}.to`} aria-label={`${def.label} to`} defaultValue={range?.to ?? ""} onChange={apply} className="py-1" wrapperClassName="w-36" />
    </span>
  );
}

/**
 * The row above the table: quick search, one editor per filter, the chips of
 * the active filters and the tools (Columns, Export) passed as children.
 * Enum options are links, so the menu works without JavaScript; the text inputs
 * sit in a plain GET form that JavaScript upgrades to a history-friendly replace.
 *
 * On a phone (docs/mobile.md) the row is the search box and the Filters button; the filters, the
 * sort (`sortOptions`: the sortable columns shown) and the tools move into the Filters sheet.
 */
export function GridFilters({
  pathname,
  schema,
  state,
  filters,
  sortOptions = [],
  children,
}: {
  pathname: string;
  schema: GridSchema;
  state: GridState;
  filters: FilterDef[];
  sortOptions?: SortOption[];
  children?: ReactNode;
}) {
  const router = useRouter();
  const replace = (patch: Partial<GridState>) => router.replace(gridHref(pathname, schema, state, patch), { scroll: false });
  const d = schema.defaultSort;
  const isDefaultSort = !!d && state.sort?.key === d.key && state.sort.dir === d.dir;
  const active = filters.filter((f) => chipText(f, state.filters) !== "");

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const next = { enums: state.filters.enums, texts: { ...state.filters.texts }, dates: { ...state.filters.dates } };
    for (const f of filters) {
      if (f.type === "text") {
        const v = String(fd.get(`f.${f.key}`) ?? "").trim();
        if (v) next.texts[f.key] = v;
        else delete next.texts[f.key];
      } else if (f.type === "date") {
        const from = String(fd.get(`f.${f.key}.from`) ?? "");
        const to = String(fd.get(`f.${f.key}.to`) ?? "");
        // The server validates the range (real dates) when it reads the URL, and reads a reversed one the right way round.
        if (from || to) next.dates[f.key] = { from: from || null, to: to || null };
        else delete next.dates[f.key];
      }
    }
    replace({ q: String(fd.get("q") ?? "").trim(), filters: next });
  };
  const submitOnBlur = (e: { currentTarget: HTMLInputElement }) => {
    const el = e.currentTarget;
    if (el.value.trim() !== el.defaultValue) el.form?.requestSubmit();
  };

  return (
    <div className="flex flex-wrap items-center gap-2 px-[18px] py-2.5 max-md:flex-nowrap max-md:px-4">
      <form action={pathname} method="get" role="search" onSubmit={onSubmit} className="flex flex-wrap items-center gap-2 max-md:min-w-0 max-md:flex-1">
        {state.tab && state.tab !== schema.defaultTab ? <input type="hidden" name="tab" value={state.tab} /> : null}
        {state.sort && !isDefaultSort ? <input type="hidden" name="sort" value={`${state.sort.dir === "desc" ? "-" : ""}${state.sort.key}`} /> : null}
        {Object.entries(state.filters.enums).map(([key, values]) => (
          <input key={key} type="hidden" name={`f.${key}`} value={values.join(",")} />
        ))}
        <span className="relative max-md:min-w-0 max-md:flex-1">
          <Icon name="search" className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted max-md:left-3" />
          <input
            key={`q${state.q}`}
            type="search"
            name="q"
            aria-label={schema.searchHint ?? "Search"}
            title={schema.searchHint}
            placeholder={schema.searchPlaceholder ?? "Search"}
            defaultValue={state.q}
            maxLength={100}
            enterKeyHint="search"
            onBlur={submitOnBlur}
            className={cx(SMALL_FIELD, schema.searchPlaceholder ? "w-52! pl-8" : "w-48! pl-8", "max-md:w-full! max-md:pl-9")}
          />
        </span>
        {filters
          .filter((f) => f.type === "text")
          .map((f) => (
            <input
              key={`${f.key}${state.filters.texts[f.key] ?? ""}`}
              type="text"
              name={`f.${f.key}`}
              aria-label={f.label}
              placeholder={f.label}
              defaultValue={state.filters.texts[f.key] ?? ""}
              maxLength={100}
              onBlur={submitOnBlur}
              className={cx(SMALL_FIELD, "w-36!", "max-md:hidden")}
            />
          ))}
        {filters
          .filter((f) => f.type === "date")
          .map((f) => (
            <DateFilter key={f.key} def={f} range={state.filters.dates[f.key]} />
          ))}
        <button type="submit" className="sr-only">
          Apply
        </button>
      </form>
      <GridFiltersSheet pathname={pathname} schema={schema} state={state} filters={filters} sortOptions={sortOptions} onSubmit={onSubmit}>
        {children}
      </GridFiltersSheet>

      {filters.map((f) => {
        if (f.type === "enum") {
          const chosen = state.filters.enums[f.key] ?? [];
          return (
            <div key={f.key} className="contents max-md:hidden">
            <Menu label={`${f.label} filter`} placement="down" trigger={<span className={cx(chosen.length ? CHIP : GHOST)}>{f.label}<Icon name="chevron-down" className="size-3" /></span>}>
              {f.options.map((o) => {
                const on = chosen.includes(o.value);
                const values = on ? chosen.filter((v) => v !== o.value) : [...chosen, o.value];
                return (
                  <Link
                    key={o.value}
                    href={gridHref(pathname, schema, state, { filters: { ...state.filters, enums: { ...state.filters.enums, [f.key]: values } } })}
                    scroll={false}
                    // Stay open while several options are picked.
                    onClick={(e) => e.stopPropagation()}
                    className={MENU_ITEM}
                  >
                    <span className={cx("inline-flex size-3.5 flex-none items-center justify-center rounded-[4px] border border-line", on && "border-btn-bg bg-btn-bg text-btn-fg")}>
                      {on ? <Icon name="check" className="size-3" /> : null}
                    </span>
                    <span>{o.label}</span>
                    <span className="sr-only">{on ? "selected" : "not selected"}</span>
                  </Link>
                );
              })}
            </Menu>
            </div>
          );
        }
        return null;
      })}

      {active.map((f) => (
        <span key={f.key} className={cx(CHIP, "max-md:hidden")}>
          <span>
            {f.label}: <b className="font-semibold">{chipText(f, state.filters)}</b>
          </span>
          <Link href={gridHref(pathname, schema, state, { filters: withoutFilter(state.filters, f.key) })} scroll={false} aria-label={`Clear ${f.label} filter`} className="inline-flex rounded-small text-muted hover:text-text">
            <Icon name="x" className="size-3" />
          </Link>
        </span>
      ))}
      {state.q ? (
        <span className={cx(CHIP, "max-md:hidden")}>
          <span>
            Search: <b className="font-semibold">{state.q}</b>
          </span>
          <Link href={gridHref(pathname, schema, state, { q: "" })} scroll={false} aria-label="Clear search" className="inline-flex rounded-small text-muted hover:text-text">
            <Icon name="x" className="size-3" />
          </Link>
        </span>
      ) : null}
      {hasActiveFilters(state) ? (
        <Link href={gridHref(pathname, schema, state, { filters: emptyFilters(), q: "" })} scroll={false} className="rounded-small px-1 text-muted underline hover:text-text max-md:hidden">
          Clear all
        </Link>
      ) : null}

      <div className="ml-auto flex items-center gap-3.5 text-muted max-md:hidden">{children}</div>
    </div>
  );
}
