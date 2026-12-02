import type { Metadata } from "next";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { placeColumns } from "@/components/places/place-columns";
import { renderPlaceDetail, renderPlaceForm } from "@/components/places/place-detail";
import { PLACE_FILTERS, PLACE_LIST } from "@/lib/places/list";
import type { Place } from "@/types/database";

export const metadata: Metadata = { title: "Places · TMS" };

export default async function PlacesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <MasterListPage<Place>
      module="places"
      title="Places"
      newLabel="New place"
      pathname="/places"
      tableKey="places"
      spec={PLACE_LIST}
      columns={placeColumns}
      filters={PLACE_FILTERS}
      searchParams={await searchParams}
      empty={{ title: "No places yet", body: "Add the warehouses and yards your trucks pick up from and deliver to." }}
      recordLabel={(r) => r.name}
      renderDetail={renderPlaceDetail}
      renderForm={renderPlaceForm}
    />
  );
}
