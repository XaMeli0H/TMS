import type { Metadata } from "next";
import Link from "next/link";
import { DataGrid } from "@/components/grid/data-grid";
import { fleetColumns, looseTrailerColumns } from "@/components/fleet/fleet-columns";
import { ManageTagsDialog } from "@/components/fleet/manage-tags-dialog";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { FLEET_BOARD_LIST, FLEET_TRAILERS_LIST, showsOrderControls } from "@/lib/fleet/board";
import { tagFilterDef, type TagColor } from "@/lib/fleet/tags";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import { withParams } from "@/lib/shell/params";
import { createClient } from "@/lib/supabase/server";
import { exportHref, gridSchemaFor, planList } from "@/lib/masterdata/list";
import { runList, tabCounts } from "@/lib/masterdata/run-list";
import type { FleetBoardRow, FleetUnattachedTrailerRow } from "@/types/database";

export const metadata: Metadata = { title: "Fleet · TMS" };

/** The fleet board: one row per truck with its driver, trailer and notes; the loose trailers on their own tab. Read-only: assignments are edited on the driver card. */
export default async function FleetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("trucks", "view");
  const params = await searchParams;
  const organizationId = session.organization.id;
  const tz = session.timezone;
  const rights = { drivers: hasModuleAccess(session, "drivers"), trailers: hasModuleAccess(session, "trailers") };
  // The room's live tags: the Tag filter's options, the picker and the manage dialog (an archived tag is not among them).
  const tagsRes = await (await createClient()).from("truck_tags").select("id, name, color").eq("organization_id", organizationId).is("archived_at", null).order("name").order("id").limit(500);
  if (tagsRes.error) console.error("[fleet] tags read failed:", tagsRes.error.message);
  const tags = (tagsRes.data ?? []) as { id: string; name: string; color: TagColor }[];
  const filters = [tagFilterDef(tags)];
  const schema = gridSchemaFor(FLEET_BOARD_LIST, filters);
  const parsed = parseGridState(params, schema);
  // The trailers tab needs trailers view; without it the link is stale and the board shows.
  const onTrailers = parsed.tab === "trailers" && rights.trailers;
  const state = parsed.tab === "trailers" && !onTrailers ? { ...parsed, tab: null } : parsed;
  // Edit mode (?edit=1) is for someone who may edit trucks, on the board only.
  const canEdit = hasModuleAccess(session, "trucks", "edit");
  const editing = canEdit && !onTrailers && params.edit === "1";
  const dragRows = editing && showsOrderControls(state);
  const trailerState = parseGridState({}, gridSchemaFor(FLEET_TRAILERS_LIST, []));

  const settings = await loadTableSettings(onTrailers ? "fleet_trailers" : "fleet");
  const [boardList, counts, prefs, looseTrailers, trailerCount] = await Promise.all([
    // Dragging rows (Edit board, board order) needs every truck on screen, so that mode reads them all.
    onTrailers ? Promise.resolve(null) : runList<FleetBoardRow>(organizationId, planList(FLEET_BOARD_LIST, state, { tz }), dragRows ? "all" : { page: state.page, size: settings.pageSize }),
    tabCounts(organizationId, FLEET_BOARD_LIST),
    loadTablePrefs(onTrailers ? "fleet_trailers" : "fleet"),
    onTrailers ? runList<FleetUnattachedTrailerRow>(organizationId, planList(FLEET_TRAILERS_LIST, trailerState, { tz }), { page: state.page, size: settings.pageSize }) : Promise.resolve(null),
    rights.trailers ? tabCounts(organizationId, FLEET_TRAILERS_LIST) : Promise.resolve(null),
  ]);
  // "trailers" counts the loose trailers, not trucks; the tab is offered only with trailers view.
  const tabs = Object.entries(FLEET_BOARD_LIST.tabs)
    .filter(([key]) => key !== "trailers" || rights.trailers)
    .map(([key, t]) => ({ key, label: t.label, count: key === "trailers" ? (trailerCount?.all ?? 0) : counts[key] }));

  const tabLabel = (state.tab && FLEET_BOARD_LIST.tabs[state.tab]?.label) || "this tab";
  const empty =
    counts.all > 0 || counts.hidden > 0 ? (
      <EmptyState title={`Nothing in ${tabLabel}`} body="Trucks in other tabs are not shown here." />
    ) : (
      <EmptyState title="No trucks yet" body="Add trucks to see them here with their drivers and trailers." />
    );

  return (
    <>
      <TopBar
        title="Fleet"
        action={
          <div className="flex items-center gap-2">
            {canEdit && !onTrailers ? (
              <Link href={withParams("/fleet", params, { edit: editing ? null : "1", page: null })} className={buttonClass("secondary")}>
                {editing ? "Done" : "Edit board"}
              </Link>
            ) : null}
            {editing ? <ManageTagsDialog tags={tags} /> : null}
            <Link href="/fleet/history" className={buttonClass("secondary")}>
              Assignment history
            </Link>
          </div>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col">
          {onTrailers && looseTrailers ? (
            <DataGrid<FleetUnattachedTrailerRow>
              tableKey="fleet_trailers"
              pathname="/fleet"
              searchParams={params}
              schema={schema}
              state={{ ...state, page: looseTrailers.page }}
              columns={looseTrailerColumns({ drivers: rights.drivers, yards: hasModuleAccess(session, "places") })}
              rows={looseTrailers.rows}
              total={looseTrailers.total}
              tabs={tabs}
              prefs={prefs}
              pageSize={settings.pageSize}
              empty={<EmptyState title="Every trailer is on a truck" body="Trailers without a truck are listed here." />}
            />
          ) : boardList ? (
            <DataGrid<FleetBoardRow>
              tableKey="fleet"
              pathname="/fleet"
              searchParams={params}
              schema={schema}
              state={{ ...state, page: boardList.page }}
              columns={fleetColumns(rights, { edit: editing, boardOrder: showsOrderControls(state), tags: canEdit ? tags : [] })}
              rows={boardList.rows}
              total={boardList.total}
              tabs={tabs}
              prefs={prefs}
              // Dragging reads every row (above): the footer must not claim more pages.
              pageSize={dragRows ? "all" : settings.pageSize}
              empty={empty}
              filters={filters}
              exportHref={exportHref("/fleet", schema, state)}
              rowHref={(r) => `/trucks?id=${r.id}`}
              layoutEdit={editing}
              sortableRows={dragRows ? { roomId: organizationId, labels: Object.fromEntries(boardList.rows.map((r) => [r.id, r.unit_number])) } : undefined}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
