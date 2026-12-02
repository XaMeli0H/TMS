import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { ALL_ROWS_CAP, PAGE_SIZE, lastPage, rowsPerPage, type PageSize } from "@/lib/grid/query";
import { gridHref } from "@/lib/grid/url-state";
import type { GridSchema, GridState } from "@/lib/grid/types";
import { PageSizeSelect } from "./page-size-select";

// Phone (docs/mobile.md): Previous and Next are 44px buttons.
const PHONE_BTN = "max-md:min-h-11 max-md:rounded-control max-md:border max-md:border-line max-md:px-3";
const LINK = `inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text ${PHONE_BTN} max-md:bg-raised`;
const OFF = `inline-flex items-center gap-1 px-1 opacity-50 ${PHONE_BTN}`;

/**
 * The grid's footer line: "1–50 of 312", the caller's extras, previous / next
 * links. With no rows there is no range (B5: the empty state already says so),
 * and it is the list's only count (p7: callers add no second one).
 * One line at every width (QA ops, OPS-9): the range and the page links never
 * wrap; the caller's extras give way with an ellipsis.
 * On a phone (docs/mobile.md): the caller's extras (totals) take a line of their own and wrap,
 * then "1–25 of 273" and Previous / Next; "Page 2 of 11" is left out.
 *
 * With a `tableKey` it offers "Rows per page" (spec 2026-12-01, B3); "All" is one
 * page of at most 1,000 rows, with "Showing the first 1,000" past that.
 */
export function GridPagination({
  pathname,
  schema,
  state,
  total,
  rowCount,
  pageSize = PAGE_SIZE,
  tableKey,
  children,
}: {
  pathname: string;
  schema: GridSchema;
  state: GridState;
  total: number;
  rowCount: number;
  pageSize?: PageSize;
  tableKey?: string;
  children?: ReactNode;
}) {
  const last = lastPage(total, pageSize);
  const from = pageSize === "all" ? 1 : (state.page - 1) * rowsPerPage(pageSize) + 1;
  const to = from + rowCount - 1;
  const prev = state.page > 1 ? gridHref(pathname, schema, state, { page: Math.min(state.page - 1, last) }) : null;
  const next = state.page < last ? gridHref(pathname, schema, state, { page: state.page + 1 }) : null;
  return (
    <div data-grid-footer className="num flex items-center gap-5 whitespace-nowrap border-t border-line px-[18px] py-2 text-muted max-md:flex-wrap max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4">
      {rowCount > 0 ? (
        <span className="shrink-0">
          {from}–{to} of {total}
        </span>
      ) : null}
      {pageSize === "all" && total > ALL_ROWS_CAP ? <span className="shrink-0">Showing the first 1,000</span> : null}
      {children ? <span className="min-w-0 truncate max-md:order-first max-md:basis-full max-md:whitespace-normal max-md:text-secondary">{children}</span> : null}
      <nav aria-label="Pages" className="ml-auto flex shrink-0 items-center gap-3 max-md:gap-2">
        {tableKey ? <PageSizeSelect tableKey={tableKey} pageSize={pageSize} firstPageHref={gridHref(pathname, schema, state, { page: 1 })} /> : null}
        <span className="max-md:hidden">
          Page {Math.min(state.page, last)} of {last}
        </span>
        {prev ? (
          <Link href={prev} scroll={false} rel="prev" className={LINK}>
            <Icon name="chevron-left" />
            Previous
          </Link>
        ) : (
          <span aria-disabled="true" className={OFF}>
            <Icon name="chevron-left" />
            Previous
          </span>
        )}
        {next ? (
          <Link href={next} scroll={false} rel="next" className={LINK}>
            Next
            <Icon name="chevron-right" />
          </Link>
        ) : (
          <span aria-disabled="true" className={OFF}>
            Next
            <Icon name="chevron-right" />
          </span>
        )}
      </nav>
    </div>
  );
}
