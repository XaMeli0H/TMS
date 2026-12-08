import type { Metadata } from "next";
import Link from "next/link";
import { DataGrid } from "@/components/grid/data-grid";
import { historyColumns } from "@/components/fleet/fleet-columns";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { historyFiltersFor, historyListFor } from "@/lib/fleet/board";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import { exportHref, gridSchemaFor, planList } from "@/lib/masterdata/list";
import { runList } from "@/lib/masterdata/run-list";
import type { FleetAssignmentHistoryRow } from "@/types/database";

export const metadata: Metadata = { title: "Assignment history · TMS" };

/** Who had which truck and trailer, and (0056) which truck each trailer was hooked to: every period, newest first. */
export default async function FleetHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("trucks", "view");
  const params = await searchParams;
  // Without trailers view only the truck periods are read, and the Unit filter is not offered.
  const rights = { drivers: hasModuleAccess(session, "drivers"), trailers: hasModuleAccess(session, "trailers") };
  const spec = historyListFor(rights);
  const filters = historyFiltersFor(rights);
  const schema = gridSchemaFor(spec, filters);
  const state = parseGridState(params, schema);
  const settings = await loadTableSettings("fleet-history");
  const [{ rows, total, page }, prefs] = await Promise.all([
    runList<FleetAssignmentHistoryRow>(session.organization.id, planList(spec, state, { tz: session.timezone }), { page: state.page, size: settings.pageSize }),
    loadTablePrefs("fleet-history"),
  ]);
  return (
    <>
      <TopBar
        title="Assignment history"
        action={
          <Link href="/fleet" className={buttonClass("secondary")}>
            Fleet board
          </Link>
        }
      />
      <div className="flex min-h-0 flex-1">
        <DataGrid<FleetAssignmentHistoryRow>
          tableKey="fleet-history"
          pathname="/fleet/history"
          searchParams={params}
          schema={schema}
          state={{ ...state, page }}
          columns={historyColumns(session.displayTimezone, rights)}
          rows={rows}
          total={total}
          filters={filters}
          prefs={prefs}
          pageSize={settings.pageSize}
          empty={<EmptyState title="No assignments yet" body="Periods appear here once a driver is given a truck or a trailer is hooked to one." />}
          exportHref={exportHref("/fleet/history", schema, state)}
          rowHref={(r) => (r.truck_id ? `/trucks?id=${r.truck_id}` : `/trailers?id=${r.trailer_id}`)}
        />
      </div>
    </>
  );
}
