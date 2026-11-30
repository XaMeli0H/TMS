import type { Metadata } from "next";
import Link from "next/link";
import { DataGrid } from "@/components/grid/data-grid";
import { fleetColumns } from "@/components/fleet/fleet-columns";
import { UnattachedTrailers } from "@/components/fleet/unattached-trailers";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { FLEET_BOARD_LIST, FLEET_TRAILERS_LIST, TRAILERS_BLOCK_CAP } from "@/lib/fleet/board";
import { loadTablePrefs } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import { exportHref, gridSchemaFor, planList } from "@/lib/masterdata/list";
import { runList, tabCounts } from "@/lib/masterdata/run-list";
import type { FleetBoardRow, FleetUnattachedTrailerRow } from "@/types/database";

export const metadata: Metadata = { title: "Fleet · TMS" };

/** The fleet board: one row per truck with its driver, trailer and notes; the trailers not on a truck below. Read-only: assignments are edited on the driver card. */
export default async function FleetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("trucks", "view");
  const params = await searchParams;
  const organizationId = session.organization.id;
  const tz = session.timezone;
  const rights = { drivers: hasModuleAccess(session, "drivers"), trailers: hasModuleAccess(session, "trailers") };
  const schema = gridSchemaFor(FLEET_BOARD_LIST, []);
  const state = parseGridState(params, schema);
  const trailerState = parseGridState({}, gridSchemaFor(FLEET_TRAILERS_LIST, []));

  const [{ rows, total, page }, counts, prefs, unattached] = await Promise.all([
    runList<FleetBoardRow>(organizationId, planList(FLEET_BOARD_LIST, state, { tz }), { page: state.page }),
    tabCounts(organizationId, FLEET_BOARD_LIST),
    loadTablePrefs("fleet"),
    rights.trailers ? runList<FleetUnattachedTrailerRow>(organizationId, planList(FLEET_TRAILERS_LIST, trailerState, { tz }), { first: TRAILERS_BLOCK_CAP }) : Promise.resolve(null),
  ]);

  const tabLabel = (state.tab && FLEET_BOARD_LIST.tabs[state.tab]?.label) || "this tab";
  const empty =
    counts.all > 0 ? (
      <EmptyState title={`Nothing in ${tabLabel}`} body="Trucks in other tabs are not shown here." />
    ) : (
      <EmptyState title="No trucks yet" body="Add trucks to see them here with their drivers and trailers." />
    );

  return (
    <>
      <TopBar
        title="Fleet"
        action={
          <Link href="/fleet/history" className={buttonClass("secondary")}>
            Assignment history
          </Link>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex h-[70vh] min-h-[360px] flex-none flex-col">
          <DataGrid<FleetBoardRow>
            tableKey="fleet"
            pathname="/fleet"
            searchParams={params}
            schema={schema}
            state={{ ...state, page }}
            columns={fleetColumns(rights)}
            rows={rows}
            total={total}
            tabs={Object.entries(FLEET_BOARD_LIST.tabs).map(([key, t]) => ({ key, label: t.label, count: counts[key] }))}
            prefs={prefs}
            empty={empty}
            exportHref={exportHref("/fleet", schema, state)}
            rowHref={(r) => `/trucks?id=${r.id}`}
          />
        </div>
        {unattached ? <UnattachedTrailers rows={unattached.rows} total={unattached.total} canOpenDrivers={rights.drivers} yards={hasModuleAccess(session, "places")} /> : null}
      </div>
    </>
  );
}
