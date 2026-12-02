import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { DataGrid } from "@/components/grid/data-grid";
import { MissingRecordPanel } from "@/components/shell/detail-panel";
import { NewRecordLink, TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn } from "@/lib/format/datetime";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { gridHref, parseGridState } from "@/lib/grid/url-state";
import type { FilterDef } from "@/lib/grid/types";
import { exportHref, gridSchemaFor, planList, resolveColumns, type ColumnsFor, type ListSpec } from "@/lib/masterdata/list";
import { readListRecord, runList, tabCounts } from "@/lib/masterdata/run-list";
import { movedTarget } from "@/lib/masterdata/form";
import { MovedNote } from "./moved-note";
import type { ModuleKey } from "@/lib/rights/modules";
import { isUuid } from "@/lib/shell/choices";
import { withParams } from "@/lib/shell/params";

type SearchParams = Record<string, string | string[] | undefined>;

/** What an entity's detail renderer gets from the list page. */
export interface DetailCtx {
  /** The active room: entity loaders filter by it, so a record of another room is "not found". */
  organizationId: string;
  canEdit: boolean;
  /** The room's zone: business days (expiry, assignment periods) and anything entered in it. */
  tz: string;
  /** The reader's display zone (SessionContext.displayTimezone): event times such as the change feed. */
  displayTz: string;
  /** todayIn(tz): the room's calendar day, for expiry tones. */
  today: string;
  /** The list without the open record. */
  closeHref: string;
  searchParams: SearchParams;
  /** withParams(pathname, searchParams, patch): e.g. href({ edit: id }) for the Edit link. */
  href: (patch: Record<string, string | null>) => string;
}

/** What an entity's form renderer gets: the room (an edit loads the row with it), where Cancel and Save return, and today. */
export interface FormCtx {
  organizationId: string;
  closeHref: string;
  today: string;
  /** The page's parameters: a new record's prefill from the URL (Places: placePrefill). */
  searchParams?: SearchParams;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The whole screen of a master-data list (spec 5.7): top bar with the create
 * action, the grid with tabs, filters, columns and export, the detail panel of
 * `?id=` and the create/edit dialog of `?new=1` / `?edit=<id>`.
 * Guarded with view; every edit control appears only with edit.
 */
export async function MasterListPage<Row extends { id: string }>(p: {
  module: ModuleKey;
  title: string;
  newLabel: string;
  pathname: string;
  tableKey: string;
  spec: ListSpec;
  columns: ColumnsFor<Row>;
  filters?: FilterDef[];
  searchParams: SearchParams;
  empty: { title: string; body: string };
  /** The whole DetailPanel (keyed by id), or null when the record is not visible. */
  renderDetail: (id: string, c: DetailCtx) => Promise<ReactNode>;
  renderForm: (mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx) => Promise<ReactNode>;
  extraAction?: ReactNode;
  /** Opt-in, phone only: TopBar's `phoneRow` (a section switch under the bar). */
  phoneRow?: ReactNode;
  /** Row checkboxes and a bulk bar (DataGrid `selection`), drawn only with the module's edit right. */
  selection?: { label: (row: Row) => string; bar: ReactNode };
  /** The record's name in the moved note ("Truck 038"), read from a row of `spec.select`. */
  recordLabel: (row: Row) => string;
}): Promise<ReactNode> {
  const session = await requireModule(p.module, "view");
  const canEdit = hasModuleAccess(session, p.module, "edit");
  const organizationId = session.organization.id;
  const tz = session.timezone;
  const today = todayIn(tz);
  const filters = p.filters ?? [];
  const schema = gridSchemaFor(p.spec, filters);
  const state = parseGridState(p.searchParams, schema);
  const href = (patch: Record<string, string | null>) => withParams(p.pathname, p.searchParams, patch);

  const settings = await loadTableSettings(p.tableKey);
  const [{ rows, total, page }, counts, prefs] = await Promise.all([
    runList<Row>(organizationId, planList(p.spec, state, { tz }), { page: state.page, size: settings.pageSize }),
    tabCounts(organizationId, p.spec),
    loadTablePrefs(p.tableKey),
  ]);

  const newHref = href({ new: "1", edit: null });
  const createLink = canEdit ? (
    <Link href={newHref} className={buttonClass("primary")}>
      {p.newLabel}
    </Link>
  ) : null;
  // A search or filter that matches nothing gets the grid's own "No matches" with "Clear all";
  // this is only the unfiltered case: the room has no records, or none in this tab.
  const anyRecords = Object.values(counts).some((n) => n > 0);
  const tabLabel = (state.tab && p.spec.tabs[state.tab]?.label) || "this tab";
  const empty = anyRecords ? (
    <EmptyState title={`Nothing in ${tabLabel}`} body="Records in other tabs are not shown here." />
  ) : (
    // The first step: add one (editors), or who does (viewers).
    <EmptyState title={p.empty.title} body={canEdit ? p.empty.body : "Ask someone with edit access to add the first one."} action={createLink} />
  );

  const closeDetail = gridHref(p.pathname, schema, state, { id: null });
  // An id that is not a record of this room (another room's, mistyped, gone) says so, as the loads and team screens do.
  const detail = state.id
    ? ((await p.renderDetail(state.id, { organizationId, canEdit, tz, displayTz: session.displayTimezone, today, closeHref: closeDetail, searchParams: p.searchParams, href })) ?? <MissingRecordPanel key="missing" closeHref={closeDetail} />)
    : null;

  // An edit that took the record off this tab (savedRecordHref): name it, with a link to its new tab.
  const moved = movedTarget(p.spec, p.searchParams);
  const movedRow = moved ? await readListRecord<Row>(organizationId, p.spec, moved.id) : null;
  const movedNote =
    moved && movedRow ? (
      <MovedNote
        label={p.recordLabel(movedRow)}
        toLabel={p.spec.tabs[moved.to].label}
        href={href({ moved: null, to: null, tab: moved.to === p.spec.defaultTab ? null : moved.to, page: null, id: moved.id })}
        closeHref={href({ moved: null, to: null })}
      />
    ) : null;

  const editId = first(p.searchParams.edit);
  const mode = !canEdit ? null : first(p.searchParams.new) === "1" ? ({ kind: "new" } as const) : isUuid(editId) ? ({ kind: "edit", id: editId } as const) : null;
  const form = mode ? await p.renderForm(mode, { organizationId, closeHref: href({ new: null, edit: null }), today, searchParams: p.searchParams }) : null;

  return (
    <>
      <TopBar
        title={p.title}
        action={
          p.extraAction || canEdit ? (
            <div className="flex items-center gap-2">
              {p.extraAction}
              {canEdit ? <NewRecordLink href={newHref} label={p.newLabel} /> : null}
            </div>
          ) : undefined
        }
        phoneRow={p.phoneRow}
      />
      {movedNote}
      <div className="flex min-h-0 flex-1">
        <DataGrid
          tableKey={p.tableKey}
          pathname={p.pathname}
          searchParams={p.searchParams}
          schema={schema}
          state={{ ...state, page }}
          columns={resolveColumns(p.columns, { today, tz, canEdit })}
          rows={rows}
          total={total}
          tabs={Object.entries(p.spec.tabs).map(([key, t]) => ({ key, label: t.label, count: counts[key] }))}
          filters={filters}
          prefs={prefs}
          pageSize={settings.pageSize}
          empty={empty}
          exportHref={exportHref(p.pathname, schema, state)}
          selection={canEdit ? p.selection : undefined}
        />
        {detail}
      </div>
      {/* Keyed per row ("new" or the edited id): moving from one row's edit to another's remounts the
          form, so EntityForm's memory of a saved row never carries over to the next row. */}
      {form && mode ? <Fragment key={mode.kind === "new" ? "new" : mode.id}>{form}</Fragment> : null}
    </>
  );
}
