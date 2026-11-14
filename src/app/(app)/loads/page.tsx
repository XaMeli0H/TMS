import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DataGrid } from "@/components/grid/data-grid";
import { LoadFooter } from "@/components/loads/load-footer";
import { LoadFormDialog } from "@/components/loads/load-form-dialog"; // TEMP (Task 7 parallel)
import { loadColumns } from "@/components/loads/load-columns";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { loadTablePrefs } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import { LOAD_LIST } from "@/lib/loads/list";
import { loadFilters } from "@/lib/loads/queries";
import { loadListTotals } from "@/lib/loads/totals";
import { exportHref, gridSchemaFor, planList } from "@/lib/masterdata/list";
import { runList, tabCounts } from "@/lib/masterdata/run-list";
import { withParams } from "@/lib/shell/params";
import type { LoadListRow } from "@/types/database";

export const metadata: Metadata = { title: "Loads · TMS" };

const PATHNAME = "/loads";

/**
 * The loads list (spec 5.7, 6): tabs with counts, filters, search, sortable
 * columns, a totals footer and CSV export. Its own page rather than
 * MasterListPage: it has the footer, and the load card and dialogs (Task 6).
 * Every read is bound to the active room; the rows, the totals and the export
 * share one plan, so the footer always describes what the grid shows.
 */
export default async function LoadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("loads", "view");
  const sp = await searchParams;
  const canEdit = hasModuleAccess(session, "loads", "edit");
  const organizationId = session.organization.id;

  const filters = await loadFilters(organizationId);
  const schema = gridSchemaFor(LOAD_LIST, filters);
  const state = parseGridState(sp, schema);
  const plan = planList(LOAD_LIST, state, { tz: session.timezone });

  const [{ rows, total, page }, counts, prefs] = await Promise.all([
    runList<LoadListRow>(organizationId, plan, { page: state.page }),
    tabCounts(organizationId, LOAD_LIST),
    loadTablePrefs("loads"),
  ]);
  const totals = total > 0 ? await loadListTotals(organizationId, plan, total) : null;

  // Shown to editors; opens nothing until Task 6 renders the dialog of `?new=1`.
  const newLoad = canEdit ? (
    <Link href={withParams(PATHNAME, sp, { new: "1", edit: null })} className={buttonClass("primary")}>
      New load
    </Link>
  ) : null;
  // A search or filter that matches nothing gets the grid's own "No matches" with "Clear all";
  // this is only the unfiltered case: the room has no loads, or none in this tab.
  const anyLoads = Object.values(counts).some((n) => n > 0);
  const empty = anyLoads ? <EmptyState title="Nothing in this view" body="Try another tab." /> : <EmptyState title="No loads here" body="Create a load to start planning the trip." action={newLoad} />;

  // ── Task 6 slot: the load card and its dialogs ─────────────────────────────
  // The card is the detail panel of `?id=<load>` (rows already link there),
  // rendered beside the grid; the dialogs are `?new=1`, `?edit=<id>` and, on the
  // card, `?status=1`, `?cancel=1`, `?assign=1` (LOAD_DIALOG_PARAMS in
  // @/lib/loads/urls), rendered after the grid. Load them with organizationId,
  // gate every edit control with canEdit (billing: accounting edit).
  const card: ReactNode = null;
  // TEMP (Task 7 parallel): the load form until LoadDialogs lands; the coordinator replaces this line.
  const dialog: ReactNode = <LoadFormDialog session={session} searchParams={sp} returnTo={withParams(PATHNAME, sp, {})} closeHref={withParams(PATHNAME, sp, { new: null, edit: null })} />;
  // ── end Task 6 slot ────────────────────────────────────────────────────────

  return (
    <>
      <TopBar title="Loads" action={newLoad ?? undefined} />
      <div className="flex min-h-0 flex-1">
        <DataGrid
          tableKey="loads"
          pathname={PATHNAME}
          searchParams={sp}
          schema={schema}
          state={{ ...state, page }}
          columns={loadColumns()}
          rows={rows}
          total={total}
          tabs={Object.entries(LOAD_LIST.tabs).map(([key, t]) => ({ key, label: t.label, count: counts[key] }))}
          filters={filters}
          prefs={prefs}
          empty={empty}
          exportHref={exportHref(PATHNAME, schema, state)}
          footer={totals ? <LoadFooter totals={totals} /> : undefined}
        />
        {card}
      </div>
      {dialog}
    </>
  );
}
