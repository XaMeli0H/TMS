import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ReassignButton } from "@/components/dispatchers/reassign-dialog";
import { DataGrid } from "@/components/grid/data-grid";
import { liveCardSlots } from "@/components/live/card-slots";
import { etaExtension } from "@/components/loads/eta-column";
import { LoadCard } from "@/components/loads/load-card";
import { loadCardExtras } from "@/components/loads/load-card-extras";
import { LoadDialogs } from "@/components/loads/load-dialogs";
import { LoadFooter } from "@/components/loads/load-footer";
import { LoadNotFound } from "@/components/loads/load-not-found";
import { LoadsEmpty } from "@/components/loads/loads-empty";
import { loadColumns } from "@/components/loads/load-columns";
import { DetailPanel } from "@/components/shell/detail-panel";
import { NewRecordLink, TopBar } from "@/components/shell/top-bar";
import { CombineButton } from "@/components/trips/combine-button";
import { TripPanel } from "@/components/trips/trip-panel";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { cardLiveInfo, gridEstimates } from "@/lib/dispatch/live-queries";
import { listDispatcherOptions } from "@/lib/dispatchers/queries";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import { LOAD_LIST, type LoadListGridRow } from "@/lib/loads/list";
import { getLoadProfit } from "@/lib/profit/queries";
import { getLoadDetail, getPickerStock, loadFilters } from "@/lib/loads/queries";
import { accountingSwitchedOff, billingSwitchedOff } from "@/lib/loads/card";
import { withRoomTabs } from "@/lib/loads/tabs";
import { currentStopIndex } from "@/lib/loads/status-machine";
import { loadListTotals } from "@/lib/loads/totals";
import { exportHref, gridSchemaFor, planList, type ListSpec } from "@/lib/masterdata/list";
import { runList, tabCounts } from "@/lib/masterdata/run-list";
import { withParams } from "@/lib/shell/params";
import { errorMessage } from "@/lib/errors/messages";
import { getTripPanel } from "@/lib/trips/panel";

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
  // No "Needs billing" tab while the room's Accounting module is off (A1-2).
  const accountingOff = accountingSwitchedOff(session);
  const list: ListSpec = withRoomTabs(LOAD_LIST, accountingOff);

  // The reads that wait for nothing start together. The rows wait for two of
  // them: the filters shape the plan, the member's settings give the page size.
  const listing = Promise.all([
    // A former dispatcher in the URL (a Reports row) is accepted, never offered.
    loadFilters(organizationId, sp["f.dispatcher"]),
    loadTableSettings("loads"),
  ]).then(async ([filters, settings]) => {
    const schema = gridSchemaFor(list, filters);
    const state = parseGridState(sp, schema);
    const plan = planList(list, state, { tz: session.timezone });
    const found = await runList<LoadListGridRow>(organizationId, plan, { page: state.page, size: settings.pageSize });
    return { filters, settings, schema, state, plan, ...found };
  });
  const [{ filters, settings, schema, state, plan, rows, total, page }, counts, prefs, members] = await Promise.all([
    listing,
    tabCounts(organizationId, list),
    loadTablePrefs("loads"),
    // Dispatchers Task 6: the "Change dispatcher" picker, for editors only.
    canEdit ? listDispatcherOptions(organizationId) : Promise.resolve([]),
  ]);
  const now = new Date();
  const [totals, estimates] = await Promise.all([
    total > 0 ? loadListTotals(organizationId, plan, total) : Promise.resolve(null),
    // Phase 3: the ETA buffer of the visible page's active rows (one chunked read each for stops, positions, hours;
    // none when the column is hidden; a failed read leaves the cells at "—").
    gridEstimates(organizationId, rows, now, prefs),
  ]);

  // Shown to editors; opens the create dialog (`?new=1`, rendered by LoadDialogs).
  const newLoad = canEdit ? (
    <Link href={withParams(PATHNAME, sp, { new: "1", edit: null })} className={buttonClass("primary")}>
      New load
    </Link>
  ) : null;
  // A search or filter that matches nothing gets the grid's own "No matches" with "Clear all";
  // this is only the unfiltered case: the room has no loads, or none in this tab.
  const anyLoads = Object.values(counts).some((n) => n > 0);
  // An empty room's first step (fix wave W2): customers and places before the first load.
  const stock = !anyLoads && canEdit ? await getPickerStock(organizationId) : null;
  const empty = anyLoads ? (
    <EmptyState title="Nothing in this view" body="Try another tab." />
  ) : (
    <LoadsEmpty newLoad={newLoad} stock={stock} canAdd={{ customers: hasModuleAccess(session, "customers", "edit"), places: hasModuleAccess(session, "places", "edit") }} />
  );

  // ── Task 6: the load card and its dialogs ─────────────────────────────────
  // The card is the detail panel of `?id=<load>` (rows link there), beside the
  // grid; the dialogs (`?status=1`, `?cancel=1`, `?assign=1`, and Task 7's
  // `?new=1`, `?edit=<id>`) come after it. Both read the active room only.
  const openId = typeof sp.id === "string" ? sp.id : Array.isArray(sp.id) ? sp.id[0] : undefined;
  let card: ReactNode = null;
  if (openId) {
    const detail = await getLoadDetail(organizationId, openId);
    const profit = detail ? ((await getLoadProfit(session, [detail.load.id]))?.[0] ?? null) : null;
    // A failed telematics read leaves the card without its live additions (logged), like the grid's cells.
    const live = detail ? await cardLiveInfo(organizationId, detail.load, detail.stops, now) : null;
    const at = detail ? currentStopIndex(detail.stops) : null;
    const current = detail && at !== null ? detail.stops[at] : null;
    card = detail ? (
      <LoadCard
        detail={detail}
        can={{ edit: canEdit, bill: hasModuleAccess(session, "accounting", "edit"), accountingView: hasModuleAccess(session, "accounting", "view"), billingOff: billingSwitchedOff(session), accountingOff }}
        tz={session.timezone}
        displayTz={session.displayTimezone}
        pathname={PATHNAME}
        searchParams={sp}
        profit={profit}
        slots={live ? liveCardSlots(live, current?.place_timezone ?? session.timezone, current?.id ?? null, session.displayTimezone, now) : undefined}
        extras={await loadCardExtras(session, detail.load, now)}
      />
    ) : (
      <LoadNotFound pathname={PATHNAME} searchParams={sp} />
    );
  }
  // 0046: `?trip=<id>` opens the trip panel in the card's place (a load's `?id` wins).
  const tripId = typeof sp.trip === "string" ? sp.trip : undefined;
  if (!openId && tripId) {
    const trip = await getTripPanel(session, tripId);
    const closeHref = withParams(PATHNAME, sp, { trip: null });
    card = trip ? (
      <TripPanel view={trip} canEdit={canEdit} closeHref={closeHref} />
    ) : (
      <DetailPanel key="missing-trip" title="Trip not found" closeHref={closeHref}>
        <p className="m-0 text-text2">{errorMessage("not_found")}</p>
      </DetailPanel>
    );
  }
  const dialog: ReactNode = <LoadDialogs session={session} pathname={PATHNAME} searchParams={sp} />;
  // ── end Task 6 slot ────────────────────────────────────────────────────────

  return (
    <>
      <TopBar title="Loads" action={canEdit ? <NewRecordLink href={withParams(PATHNAME, sp, { new: "1", edit: null })} label="New load" /> : undefined} />
      <div className="flex min-h-0 flex-1">
        <DataGrid
          tableKey="loads"
          pathname={PATHNAME}
          searchParams={sp}
          schema={schema}
          state={{ ...state, page }}
          columns={loadColumns([etaExtension(estimates)])}
          rows={rows}
          total={total}
          tabs={Object.entries(list.tabs).map(([key, t]) => ({ key, label: t.label, count: counts[key] }))}
          filters={filters}
          prefs={prefs}
          pageSize={settings.pageSize}
          empty={empty}
          exportHref={exportHref(PATHNAME, schema, state)}
          footer={totals ? <LoadFooter totals={totals} /> : undefined}
          selection={
            canEdit
              ? {
                  label: (r) => `load ${r.load_number}`,
                  bar: (
                    <>
                      <ReassignButton kind="loads" members={members} canMoveLoads={false} />
                      <CombineButton />
                    </>
                  ),
                }
              : undefined
          }
        />
        {card}
      </div>
      {dialog}
    </>
  );
}
