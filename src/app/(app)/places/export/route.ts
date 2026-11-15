import { placeColumns } from "@/components/places/place-columns";
import { PLACE_FILTERS, PLACE_LIST } from "@/lib/places/list";
import { csvExportResponse } from "@/lib/masterdata/export";
import type { Place } from "@/types/database";

/** CSV of the places list with the same URL state as /places. */
export async function GET(request: Request) {
  return csvExportResponse<Place>({ module: "places", spec: PLACE_LIST, filters: PLACE_FILTERS, tableKey: "places", columns: placeColumns, filename: "places", request });
}
