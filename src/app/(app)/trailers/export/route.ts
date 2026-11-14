import { trailerColumns } from "@/components/trailers/trailer-columns";
import { csvExportResponse } from "@/lib/masterdata/export";
import { TRAILER_FILTERS, TRAILER_LIST } from "@/lib/trailers/list";
import type { Trailer } from "@/types/database";

/** CSV of the trailers list with the same URL state as /trailers. */
export async function GET(request: Request) {
  return csvExportResponse<Trailer>({ module: "trailers", spec: TRAILER_LIST, filters: TRAILER_FILTERS, tableKey: "trailers", columns: trailerColumns, filename: "trailers", request });
}
