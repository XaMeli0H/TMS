import Link from "next/link";
import type { ReactElement, ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs } from "@/components/ui/tabs";
import { phoneRoles } from "@/lib/grid/phone";
import { isHidden, orderColumns } from "@/lib/grid/prefs";
import { lastPage, type PageSize } from "@/lib/grid/query";
import { emptyFilters, gridHref, hasActiveFilters } from "@/lib/grid/url-state";
import type { ColumnDef, ColumnPrefs, FilterDef, GridSchema, GridState, GridTabDef } from "@/lib/grid/types";
import { GridColumnsMenu, type ColumnChoice } from "./grid-columns-menu";
import { GridFilters } from "./grid-filters";
import { GridHeader, nextSort } from "./grid-header";
import { GridKeyboard } from "./grid-keyboard";
import { LayoutHeader } from "./layout-header";
import { GridPagination } from "./grid-pagination";
import { GridSelection, PageCheck, RowCheck, SelectionBar } from "./grid-selection";
import { SortableRows } from "./sortable-rows";

const choice = <Row,>(c: ColumnDef<Row>, visible: boolean): ColumnChoice => ({ key: c.key, header: c.header, hideable: c.hideable !== false, pinned: c.pinned, visible });

/**
 * One table for every list. A server component: `cell` runs on the server and
 * the state comes from the URL (`state`, see parseGridState). Tabs, sort headers,
 * rows and pagination are plain links, so the grid works without JavaScript;
 * the small client islands add keyboard shortcuts, filter inputs and the columns menu.
 * Cell content must not contain links of its own: the first cell's content is the row's link.
 * `searchParams` is the raw query the caller parsed `state` from; the grid reads only `state`.
 *
 * On a phone (docs/mobile.md) the same table is drawn as card rows by CSS (globals.css, data-cards):
 * each column has a phone role (ColumnDef.phone, defaults in phoneRoles) and may give a shorter
 * phoneCell; the filters, sort, columns and export move into the Filters sheet, and the footer is
 * Previous / Next. No second copy of the rows is rendered.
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
  /** Where a row's link goes; by default the same list with `?id=<row>` (the detail panel). The Fleet board opens the truck card instead. */
  rowHref?: (row: Row) => string;
  /**
   * Row checkboxes for a bulk action (dispatchers Task 6): `label` names a row for its
   * checkbox, `bar` (a client component reading useGridSelection) shows while rows
   * are checked. Not drawn on a phone. `onSelectionChange` only from a client caller.
   */
  selection?: { label: (row: Row) => string; bar: ReactNode; onSelectionChange?: (ids: string[]) => void };
  /** The user's page size for this list (spec 2026-12-01, B3); the caller ran its query with the same size. */
  pageSize?: PageSize;
  /** Rows can be dragged to a new place (the Fleet board's edit mode, in the board's own order): the rows' first cells hold RowDragHandle, the drop goes to placeBoardUnit in this room. */
  sortableRows?: { roomId: string; labels: Record<string, string> };
  /** The header cells can be dragged and resized (the Fleet board's edit mode); each change is saved as the user's column prefs. */
  layoutEdit?: boolean;
}) {
  const { pathname, schema, state, rows, total, prefs } = p;
  const ordered = orderColumns(p.columns, prefs);
  const visible = ordered.filter((c) => !isHidden(c, prefs));
  // The row link wraps the first column that allows it (the Fleet board's edit buttons opt out).
  const linkAt = visible.findIndex((c) => c.link !== false);
  const last = lastPage(total, p.pageSize);
  const filtered = hasActiveFilters(state);
  const roles = phoneRoles(visible);
  const hasSecondary = visible.some((c) => roles[c.key] === "secondary");
  const hasTertiary = visible.some((c) => roles[c.key] === "tertiary");
  const sel = p.selection;
  const rowIds = rows.map((r) => r.id);

  let bodyRows: ReactElement[] = [];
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
    bodyRows = rows.map((row) => {
      const selected = row.id === state.id;
      const href = p.rowHref ? p.rowHref(row) : gridHref(pathname, schema, state, { id: row.id });
      return (
        <tr key={row.id} data-row="" data-row-id={row.id} aria-selected={selected} tabIndex={-1} className="cursor-pointer focus-visible:[outline-offset:-2px]">
          {sel ? (
            <td data-phone="hidden" className={cx("border-b border-line2 py-2 pl-[18px] align-top", selected && "bg-sel")}>
              <RowCheck id={row.id} label={sel.label(row)} order={rowIds} />
            </td>
          ) : null}
          {visible.map((c, i) => {
            const content = c.cell(row);
            // A shorter phone version beside the desktop one; each is display:none on the other side (no box on a desktop).
            // A phoneCell with nothing to say for this row leaves the card without the column.
            const phone = c.phoneCell ? c.phoneCell(row) : undefined;
            const role = c.phoneCell && (phone === null || phone === "" || phone === false) ? "hidden" : roles[c.key];
            const shown = c.phoneCell ? (
              <>
                <span className="contents max-md:hidden">{content}</span>
                <span className="hidden max-md:inline">{phone}</span>
              </>
            ) : (
              content
            );
            return (
              <td
                key={c.key}
                data-phone={role}
                data-align={c.align === "right" ? "right" : undefined}
                // Plain text is cut to one line: the full text is the cell's tooltip (fix wave 1115, item 6).
                title={typeof content === "string" && content !== "" ? content : undefined}
                className={cx(
                  "overflow-hidden text-ellipsis whitespace-nowrap border-b border-line2 px-2 py-2 align-top first:pl-[18px] last:pr-[18px]",
                  c.align === "right" && "text-right",
                  selected && "bg-sel",
                  selected && i === 0 && "shadow-[inset_2px_0_0_var(--selbar)]",
                )}
              >
                {i === linkAt ? (
                  <Link href={href} scroll={false} className="block overflow-hidden text-ellipsis">
                    {shown}
                  </Link>
                ) : (
                  shown
                )}
              </td>
            );
          })}
        </tr>
      );
    });
    body = (
      <GridKeyboard className="min-h-0 flex-1 overflow-auto">
        {/* The card's line breaks are the row's ::before / ::after (globals.css): none, one or both by the roles in use. */}
        <table data-cards="" data-card-breaks={hasSecondary && hasTertiary ? undefined : hasSecondary || hasTertiary ? "1" : "0"} className="num w-full table-fixed border-collapse">
          <colgroup>
            {sel ? <col style={{ width: 36 }} /> : null}
            {visible.map((c) => (
              <col key={c.key} style={c.width ? { width: c.width } : undefined} />
            ))}
          </colgroup>
          {p.layoutEdit ? (
            <LayoutHeader
              tableKey={p.tableKey}
              columns={visible.map((c) => {
                const sorted = state.sort?.key === c.key ? state.sort.dir : null;
                return {
                  key: c.key,
                  header: c.header,
                  align: c.align === "right" ? "right" : undefined,
                  pinned: c.pinned,
                  sortHref: c.sortable ? gridHref(pathname, schema, state, { sort: nextSort(state.sort, c.key) }) : undefined,
                  sorted,
                  width: c.width,
                };
              })}
              fullOrder={ordered.map((c) => c.key)}
              hidden={ordered.filter((c) => isHidden(c, prefs)).map((c) => c.key)}
              widths={prefs?.widths ?? {}}
              lead={sel ? <PageCheck ids={rowIds} /> : undefined}
            />
          ) : (
            <GridHeader pathname={pathname} schema={schema} state={state} columns={visible} lead={sel ? <PageCheck ids={rowIds} /> : undefined} />
          )}
          {p.sortableRows ? (
            <SortableRows ids={rowIds} rows={Object.fromEntries(rowIds.map((id, i) => [id, bodyRows[i]]))} roomId={p.sortableRows.roomId} labels={p.sortableRows.labels} />
          ) : (
            <tbody>{bodyRows}</tbody>
          )}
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

  const grid = (
    <div data-grid-root="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {p.tabs && p.tabs.length > 0 ? (
        <Tabs
          label="Views"
          active={state.tab ?? p.tabs[0].key}
          items={p.tabs.map((t) => ({ key: t.key, label: t.label, count: t.count, href: gridHref(pathname, schema, state, { tab: t.key }) }))}
        />
      ) : null}
      <GridFilters
        pathname={pathname}
        schema={schema}
        state={state}
        filters={p.filters ?? []}
        sortOptions={ordered.filter((c) => c.sortable && schema.sortable.includes(c.key)).map((c) => ({ key: c.key, header: c.header }))}
      >
        {tools}
      </GridFilters>
      {sel ? <SelectionBar>{sel.bar}</SelectionBar> : null}
      {body}
      <GridPagination pathname={pathname} schema={schema} state={state} total={total} rowCount={rows.length} pageSize={p.pageSize} tableKey={p.sortableRows ? undefined : p.tableKey}>
        {p.footer}
      </GridPagination>
    </div>
  );
  return sel ? (
    <GridSelection rowIds={rowIds} onSelectionChange={sel.onSelectionChange}>
      {grid}
    </GridSelection>
  ) : (
    grid
  );
}
