import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { gridHref } from "@/lib/grid/url-state";
import type { ColumnDef, GridSchema, GridState } from "@/lib/grid/types";

/** ascending, then descending, then the screen's default order. */
export function nextSort(current: GridState["sort"], key: string): GridState["sort"] {
  if (current?.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}

export function GridHeader<Row>({ pathname, schema, state, columns, lead }: { pathname: string; schema: GridSchema; state: GridState; columns: ColumnDef<Row>[]; lead?: ReactNode }) {
  return (
    <thead>
      <tr>
        {lead ? (
          <th scope="col" className="border-b border-line py-[7px] pl-[18px] text-left">
            {lead}
          </th>
        ) : null}
        {columns.map((c) => {
          const right = c.align === "right";
          const sorted = state.sort?.key === c.key ? state.sort.dir : null;
          const cls = cx(
            "overflow-hidden text-ellipsis whitespace-nowrap border-b border-line px-2 py-[7px] text-secondary font-medium text-muted first:pl-[18px] last:pr-[18px]",
            right ? "text-right" : "text-left",
          );
          if (!c.sortable) {
            return (
              <th key={c.key} scope="col" className={cls}>
                {c.header}
              </th>
            );
          }
          return (
            <th key={c.key} scope="col" aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"} className={cls}>
              <Link
                href={gridHref(pathname, schema, state, { sort: nextSort(state.sort, c.key) })}
                scroll={false}
                className={cx("inline-flex max-w-full items-center gap-1 rounded-small hover:text-text", sorted && "text-text", right && "flex-row-reverse")}
              >
                <span className="truncate">{c.header}</span>
                {sorted ? <Icon name="chevron-down" className={cx("size-3", sorted === "asc" && "rotate-180")} /> : null}
              </Link>
            </th>
          );
        })}
      </tr>
    </thead>
  );
}
