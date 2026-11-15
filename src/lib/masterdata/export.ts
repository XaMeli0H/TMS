import "server-only";
import { errorCode } from "@/lib/actions/action-error";
import { requireModule } from "@/lib/auth/guards";
import { errorMessage } from "@/lib/errors/messages";
import { todayIn } from "@/lib/format/datetime";
import { toCsv } from "@/lib/grid/csv";
import { applyColumnPrefs, loadTablePrefs } from "@/lib/grid/prefs";
import { parseGridState } from "@/lib/grid/url-state";
import type { ColumnPrefs, FilterDef } from "@/lib/grid/types";
import type { ModuleKey } from "@/lib/rights/modules";
import { gridSchemaFor, planList, resolveColumns, type ColumnsFor, type ListSpec } from "./list";
import { runList } from "./run-list";

/**
 * GET /<entity>/export: the rows of the screen (same tab, filters, search and
 * sort, every page) with the user's visible columns, as CSV. Guarded like the
 * page (view), so a user without the module is redirected, not served.
 */
export async function csvExportResponse<Row>(o: {
  module: ModuleKey;
  spec: ListSpec;
  filters: FilterDef[];
  tableKey: string;
  columns: ColumnsFor<Row>;
  /** Columns that depend on the exported rows (Phase 3: the loads' ETA buffer); replaces `columns` when given. */
  columnsForRows?: (rows: Row[], prefs: ColumnPrefs | null) => Promise<ColumnsFor<Row>>;
  filename: string;
  request: Request;
}): Promise<Response> {
  const session = await requireModule(o.module, "view");
  const url = new URL(o.request.url);
  const state = parseGridState(Object.fromEntries(url.searchParams), gridSchemaFor(o.spec, o.filters));
  const today = todayIn(session.timezone);
  let rows: Row[];
  try {
    rows = (await runList<Row>(session.organization.id, planList(o.spec, state, { tz: session.timezone }), "all")).rows;
  } catch (e) {
    const code = errorCode(e);
    if (code !== "too_many_rows") throw e;
    return new Response(errorMessage(code), { status: 413, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  const prefs = await loadTablePrefs(o.tableKey);
  const source = o.columnsForRows ? await o.columnsForRows(rows, prefs) : o.columns;
  const columns = applyColumnPrefs(resolveColumns(source, { today, tz: session.timezone }), prefs);
  return new Response(toCsv(columns, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${o.filename}-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
