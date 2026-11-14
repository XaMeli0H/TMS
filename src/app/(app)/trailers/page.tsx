import type { Metadata } from "next";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { trailerColumns } from "@/components/trailers/trailer-columns";
import { renderTrailerDetail, renderTrailerForm } from "@/components/trailers/trailer-detail";
import { TRAILER_FILTERS, TRAILER_LIST } from "@/lib/trailers/list";
import type { Trailer } from "@/types/database";

export const metadata: Metadata = { title: "Trailers · TMS" };

export default async function TrailersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <MasterListPage<Trailer>
      module="trailers"
      title="Trailers"
      newLabel="New trailer"
      pathname="/trailers"
      tableKey="trailers"
      spec={TRAILER_LIST}
      columns={trailerColumns}
      filters={TRAILER_FILTERS}
      searchParams={await searchParams}
      empty={{ title: "No trailers yet", body: "Add your first trailer to assign it to drivers and loads." }}
      renderDetail={renderTrailerDetail}
      renderForm={renderTrailerForm}
    />
  );
}
