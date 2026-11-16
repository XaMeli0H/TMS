import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { PAGE_SIZE, lastPage } from "@/lib/grid/query";
import { gridHref } from "@/lib/grid/url-state";
import type { GridSchema, GridState } from "@/lib/grid/types";

const LINK = "inline-flex items-center gap-1 rounded-small px-1 text-text2 hover:text-text";
const OFF = "inline-flex items-center gap-1 px-1 opacity-50";

/**
 * The grid's footer line: "1–50 of 312", the caller's extras, previous / next
 * links. With no rows there is no range (B5: the empty state already says so),
 * and it is the list's only count (p7: callers add no second one).
 * One line at every width (QA ops, OPS-9): the range and the page links never
 * wrap; the caller's extras give way with an ellipsis.
 */
export function GridPagination({ pathname, schema, state, total, rowCount, children }: { pathname: string; schema: GridSchema; state: GridState; total: number; rowCount: number; children?: ReactNode }) {
  const last = lastPage(total);
  const from = (state.page - 1) * PAGE_SIZE + 1;
  const to = from + rowCount - 1;
  const prev = state.page > 1 ? gridHref(pathname, schema, state, { page: Math.min(state.page - 1, last) }) : null;
  const next = state.page < last ? gridHref(pathname, schema, state, { page: state.page + 1 }) : null;
  return (
    <div data-grid-footer className="num flex items-center gap-5 whitespace-nowrap border-t border-line px-[18px] py-2 text-muted">
      {rowCount > 0 ? (
        <span className="shrink-0">
          {from}–{to} of {total}
        </span>
      ) : null}
      {children ? <span className="min-w-0 truncate">{children}</span> : null}
      <nav aria-label="Pages" className="ml-auto flex shrink-0 items-center gap-3">
        <span>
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
