import { accidentColumns } from "@/components/safety/accident-columns";
import { requireModule } from "@/lib/auth/guards";
import { csvExportResponse } from "@/lib/masterdata/export";
import { ACCIDENT_LIST } from "@/lib/safety/list";
import { accidentFilters } from "@/lib/safety/queries";
import type { AccidentListRow } from "@/types/database";

/** CSV of the accidents list with the same URL state (and the same driver options) as /safety/accidents. */
export async function GET(request: Request) {
  const session = await requireModule("safety", "view");
  const filters = await accidentFilters(session.organization.id);
  return csvExportResponse<AccidentListRow>({ module: "safety", spec: ACCIDENT_LIST, filters, tableKey: "safety-accidents", columns: accidentColumns, filename: "accidents", request });
}
