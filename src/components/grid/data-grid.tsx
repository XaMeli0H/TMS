import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs } from "@/components/ui/tabs";
import { isHidden, orderColumns } from "@/lib/grid/prefs";
import { lastPage } from "@/lib/grid/query";
import { emptyFilters, gridHref, hasActiveFilters } from "@/lib/grid/url-state";
import type { ColumnDef, ColumnPrefs, FilterDef, GridSchema, GridState, GridTabDef } from "@/lib/grid/types";
import { GridColumnsMenu, type ColumnChoice } from "./grid-columns-menu";
import { GridFilters } from "./grid-filters";
import { GridHeader } from "./grid-header";
import { GridKeyboard } from "./grid-keyboard";
import { GridPagination } from "./grid-pagination";

const choice = <Row,>(c: ColumnDef<Row>, visible: boolean): ColumnChoice => ({ key: c.key, header: c.header, hideable: c.hideable !== false, visible });

/**
 * One table for every list. A server component: `cell` runs on the server and
 * the state comes from the URL (`state`, see parseGridState). Tabs, sort headers,
 * rows and pagination are plain links, so the grid works without JavaScript;
 * the small client islands add keyboard shortcuts, filter inputs and the columns menu.
 * Cell content must not contain links of its own: the first cell's content is the row's link.
 * `searchParams` is the raw query the caller parsed `state` from; the grid reads only `state`.
 */
export function DataGrid<Row extends { id: string }>(p: {
  tableKey: string;
  pathname: string;
  searchParams: Record<string, string | string[] | undefined>;
  /** The same schema the caller parsed `state` with: links are built with it. */
  schema: GridSchema;
  state: GridState;
  columns: ColumnDef<Row>[];
  rows: Row[];
  total: number;
  tabs?: GridTabDef[];
  filters?: FilterDef[];
  prefs: ColumnPrefs | null;
  empty: ReactNode;
  exportHref?: string;
  footer?: ReactNode;
}) {
  const { pathname, schema, state, rows, total, prefs } = p;
  const ordered = orderColumns(p.columns, prefs);
  const visible = ordered.filter((c) => !isHidden(c, prefs));
  const last = lastPage(total);
  const filtered = hasActiveFilters(state);

  let body: ReactNode;
  if (total === 0) {
    body = filtered ? (
      <EmptyState
        title="No matches"
        body="Nothing fits the current filters."
        action={
          <Link href={gridHref(pathname, schema, state, { filters: emptyFilters(), q: "" })} className={buttonClass("secondary")}>
            Clear all
          </Link>
        }
      />
    ) : (
      p.empty
    );
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        title="This page is past the end"
        body={`The list has ${last} ${last === 1 ? "page" : "pages"}.`}
        action={
          <Link href={gridHref(pathname, schema, state, { page: last })} className={buttonClass("secondary")}>
            Go to page {last}
          </Link>
        }
      />
    );
  } else {
    body = (
      <GridKeyboard className="min-h-0 flex-1 overflow-auto">
        <table className="num w-full table-fixed border-collapse">
          <colgroup>
            {visible.map((c) => (
              <col key={c.key} style={c.width ? { width: c.width } : undefined} />
            ))}
          </colgroup>
          <GridHeader pathname={pathname} schema={schema} state={state} columns={visible} />
          <tbody>
            {rows.map((row) => {
              const selected = row.id === state.id;
              const href = gridHref(pathname, schema, state, { id: row.id });
              return (
                <tr key={row.id} data-row="" data-row-id={row.id} aria-selected={selected} tabIndex={-1} className="cursor-pointer focus-visible:[outline-offset:-2px]">
                  {visible.map((c, i) => {
                    const content = c.cell(row);
                    return (
                      <td
                        key={c.key}
                        // Plain text is cut to one line: the full text is the cell's tooltip (fix wave 1115, item 6).
                        title={typeof content === "string" && content !== "" ? content : undefined}
                        className={cx(
                          "overflow-hidden text-ellipsis whitespace-nowrap border-b border-line2 px-2 py-2 align-top first:pl-[18px] last:pr-[18px]",
                          c.align === "right" && "text-right",
                          selected && "bg-sel",
                          selected && i === 0 && "shadow-[inset_2px_0_0_var(--selbar)]",
                        )}
                      >
                        {i === 0 ? (
                          <Link href={href} scroll={false} className="block overflow-hidden text-ellipsis">
                            {content}
                          </Link>
                        ) : (
                          content
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </GridKeyboard>
    );
  }

  const tools = (
    <>
      <GridColumnsMenu
        tableKey={p.tableKey}
        columns={ordered.map((c) => choice(c, !isHidden(c, prefs)))}
        defaults={orderColumns(p.columns, null).map((c) => choice(c, !isHidden(c, null)))}
        widths={prefs?.widths ?? {}}
      />
      {p.exportHref ? (
        <a href={p.exportHref} download className="rounded-small px-1 text-muted hover:text-text">
          Export
        </a>
      ) : null}
    </>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {p.tabs && p.tabs.length > 0 ? (
        <Tabs
          label="Views"
          active={state.tab ?? p.tabs[0].key}
          items={p.tabs.map((t) => ({ key: t.key, label: t.label, count: t.count, href: gridHref(pathname, schema, state, { tab: t.key }) }))}
        />
      ) : null}
      <GridFilters pathname={pathname} schema={schema} state={state} filters={p.filters ?? []}>
        {tools}
      </GridFilters>
      {body}
      <GridPagination pathname={pathname} schema={schema} state={state} total={total} rowCount={rows.length}>
        {p.footer}
      </GridPagination>
    </div>
  );
}
