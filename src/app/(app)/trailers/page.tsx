import type { Metadata } from "next";
import { BulkStatusBar } from "@/components/masterdata/bulk-status-bar";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { trailerColumns } from "@/components/trailers/trailer-columns";
import { renderTrailerDetail, renderTrailerForm } from "@/components/trailers/trailer-detail";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { roomFleetPickOptions } from "@/lib/fleet/queries";
import { TRAILER_LIST, trailerFilters } from "@/lib/trailers/list";
import { TRAILER_STATUSES } from "@/lib/trailers/model";
import type { TrailerListRow } from "@/types/database";

export const metadata: Metadata = { title: "Trailers · TMS" };

export default async function TrailersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The type and ownership filters list the room's own names (0032), the Home yard filter its live yards (0041):
  // the room comes from the guard MasterListPage repeats. The Home yard column is for members with Places view.
  const session = await requireModule("trailers", "view");
  return (
    <MasterListPage<TrailerListRow>
      module="trailers"
      title="Trailers"
      newLabel="New trailer"
      pathname="/trailers"
      tableKey="trailers"
      spec={TRAILER_LIST}
      columns={(c) => trailerColumns(c, { homeYard: hasModuleAccess(session, "places") })}
      filters={trailerFilters(await roomFleetPickOptions(session.organization.id))}
      searchParams={await searchParams}
      empty={{ title: "No trailers yet", body: "Add your first trailer to assign it to drivers and loads." }}
      selection={{ label: (r) => `Trailer ${r.unit_number}`, bar: <BulkStatusBar entity="trailers" options={TRAILER_STATUSES} /> }}
      recordLabel={(t) => `Trailer ${t.unit_number}`}
      renderDetail={renderTrailerDetail}
      renderForm={renderTrailerForm}
    />
  );
}
