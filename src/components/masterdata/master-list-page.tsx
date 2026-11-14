import Link from "next/link";
import type { ReactNode } from "react";
import { DataGrid } from "@/components/grid/data-grid";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn } from "@/lib/format/datetime";
import { loadTablePrefs } from "@/lib/grid/prefs";
import { gridHref, parseGridState } from "@/lib/grid/url-state";
import type { FilterDef } from "@/lib/grid/types";
import { exportHref, gridSchemaFor, planList, resolveColumns, type ColumnsFor, type ListSpec } from "@/lib/masterdata/list";
import { runList, tabCounts } from "@/lib/masterdata/run-list";
import type { ModuleKey } from "@/lib/rights/modules";
import { isUuid } from "@/lib/shell/choices";
import { withParams } from "@/lib/shell/params";

type SearchParams = Record<string, string | string[] | undefined>;

/** What an entity's detail renderer gets from the list page. */
export interface DetailCtx {
  canEdit: boolean;
  tz: string;
  /** todayIn(tz): the room's calendar day, for expiry tones. */
  today: string;
  /** The list without the open record. */
  closeHref: string;
  searchParams: SearchParams;
  /** withParams(pathname, searchParams, patch): e.g. href({ edit: id }) for the Edit link. */
  href: (patch: Record<string, string | null>) => string;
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
  renderForm: (mode: { kind: "new" } | { kind: "edit"; id: string }, c: { closeHref: string; today: string }) => Promise<ReactNode>;
  extraAction?: ReactNode;
}): Promise<ReactNode> {
  const session = await requireModule(p.module, "view");
  const canEdit = hasModuleAccess(session, p.module, "edit");
  const tz = session.timezone;
  const today = todayIn(tz);
  const filters = p.filters ?? [];
  const schema = gridSchemaFor(p.spec, filters);
  const state = parseGridState(p.searchParams, schema);
  const href = (patch: Record<string, string | null>) => withParams(p.pathname, p.searchParams, patch);

  const [{ rows, total }, counts, prefs] = await Promise.all([
    runList<Row>(planList(p.spec, state), { page: state.page }),
    tabCounts(p.spec),
    loadTablePrefs(p.tableKey),
  ]);

  const newHref = href({ new: "1", edit: null });
  const createLink = canEdit ? (
    <Link href={newHref} className={buttonClass("primary")}>
      {p.newLabel}
    </Link>
  ) : null;
  const anyRecords = Object.values(counts).some((n) => n > 0);
  const empty = anyRecords ? (
    <EmptyState title="Nothing in this view" body="Try another tab." />
  ) : (
    <EmptyState title={p.empty.title} body={p.empty.body} action={createLink} />
  );

  const detail = state.id
    ? await p.renderDetail(state.id, { canEdit, tz, today, closeHref: gridHref(p.pathname, schema, state, { id: null }), searchParams: p.searchParams, href })
    : null;

  const editId = first(p.searchParams.edit);
  const mode = !canEdit ? null : first(p.searchParams.new) === "1" ? ({ kind: "new" } as const) : isUuid(editId) ? ({ kind: "edit", id: editId } as const) : null;
  const form = mode ? await p.renderForm(mode, { closeHref: href({ new: null, edit: null }), today }) : null;

  return (
    <>
      <TopBar
        title={p.title}
        action={
          p.extraAction || createLink ? (
            <div className="flex items-center gap-2">
              {p.extraAction}
              {createLink}
            </div>
          ) : undefined
        }
      />
      <div className="flex min-h-0 flex-1">
        <DataGrid
          tableKey={p.tableKey}
          pathname={p.pathname}
          searchParams={p.searchParams}
          schema={schema}
          state={state}
          columns={resolveColumns(p.columns, { today, tz })}
          rows={rows}
          total={total}
          tabs={Object.entries(p.spec.tabs).map(([key, t]) => ({ key, label: t.label, count: counts[key] }))}
          filters={filters}
          prefs={prefs}
          empty={empty}
          exportHref={exportHref(p.pathname, schema, state)}
        />
        {detail}
      </div>
      {form}
    </>
  );
}
