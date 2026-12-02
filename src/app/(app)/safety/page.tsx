import type { Metadata } from "next";
import Link from "next/link";
import { DataGrid } from "@/components/grid/data-grid";
import { ComplianceForm } from "@/components/safety/compliance-form";
import { expirationColumns } from "@/components/safety/expiration-columns";
import { renderExpirationDetail } from "@/components/safety/expiration-detail";
import { SafetySections } from "@/components/safety/safety-sections";
import { MissingRecordPanel } from "@/components/shell/detail-panel";
import { TopBar } from "@/components/shell/top-bar";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { setComplianceItemArchived } from "@/lib/actions/safety";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn } from "@/lib/format/datetime";
import { loadTablePrefs, loadTableSettings } from "@/lib/grid/prefs";
import { gridHref, parseGridState } from "@/lib/grid/url-state";
import { EXPIRATION_FILTERS, EXPIRATION_TABS, EXPIRATIONS_SCHEMA } from "@/lib/safety/expirations";
import { expirationTabCounts, getComplianceItem, getExpiration, listCrewOptions, listExpirations } from "@/lib/safety/queries";
import { isUuid } from "@/lib/shell/choices";
import { withParams } from "@/lib/shell/params";

export const metadata: Metadata = { title: "Safety · TMS" };

const PATH = "/safety";
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Safety → Expirations (Phase 7): every dated paper of the room's live
 * drivers, trucks and trailers (master data's CDL, medical card, inspection
 * and registration, and the Safety papers), what needs attention first.
 * Guarded at safety view; Add paper, Edit and Archive show for safety edit.
 * "Today" is the room's (todayIn of its zone); every read is bound to the
 * active room (src/lib/safety/queries.ts).
 */
export default async function SafetyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("safety", "view");
  const sp = await searchParams;
  const organizationId = session.organization.id;
  const canEdit = hasModuleAccess(session, "safety", "edit");
  const today = todayIn(session.timezone);
  const state = parseGridState(sp, EXPIRATIONS_SCHEMA);
  const href = (patch: Record<string, string | null>) => withParams(PATH, sp, patch);

  const settings = await loadTableSettings("safety-expirations");
  const [{ rows, total, page }, counts, prefs] = await Promise.all([
    listExpirations(organizationId, state, today, { page: state.page, size: settings.pageSize }),
    expirationTabCounts(organizationId, today),
    loadTablePrefs("safety-expirations"),
  ]);

  const closeDetail = gridHref(PATH, EXPIRATIONS_SCHEMA, state, { id: null });
  const detail = state.id
    ? ((await renderExpirationDetail(state.id, { organizationId, today, canEdit, closeHref: closeDetail, searchParams: sp, href })) ?? <MissingRecordPanel key="missing" closeHref={closeDetail} />)
    : null;

  // The paper dialog: `?paper=new` (any owner of the room) or `?paper=<item id>` (its own owner).
  let dialog = null;
  const paper = first(sp.paper);
  const closeDialog = href({ paper: null });
  if (canEdit && paper === "new") {
    dialog = <ComplianceForm key="new" item={null} owner={null} choices={await listCrewOptions(organizationId)} closeHref={closeDialog} />;
  } else if (canEdit && isUuid(paper)) {
    const [item, row] = await Promise.all([getComplianceItem(organizationId, paper), getExpiration(organizationId, paper)]);
    if (item && row && item.archived_at === null) {
      dialog = (
        <ComplianceForm
          key={item.id}
          item={item}
          owner={{ type: row.owner_type, id: row.owner_id, name: row.owner_name }}
          closeHref={closeDialog}
          archive={setComplianceItemArchived.bind(null, organizationId, item.id, true)}
        />
      );
    }
  }

  const add = canEdit ? (
    <Link href={href({ paper: "new", archive: null })} scroll={false} className={buttonClass("primary")}>
      Add paper
    </Link>
  ) : null;
  const any = Object.values(counts).some((n) => n > 0);
  const tabLabel = EXPIRATION_TABS.find((t) => t.key === state.tab)?.label ?? "this tab";
  const empty = any ? (
    <EmptyState title={`Nothing in ${tabLabel}`} body="Papers in other tabs are not shown here." />
  ) : (
    <EmptyState title="No dated papers yet" body="CDL, medical card, inspection and registration dates from the cards show here, with the papers added here." action={add} />
  );

  return (
    <>
      <TopBar
        title="Safety"
        action={
          <div className="flex items-center gap-2">
            <SafetySections active="expirations" />
            {add}
          </div>
        }
        phoneRow={<SafetySections active="expirations" phone />}
      />
      <div className="flex min-h-0 flex-1">
        <DataGrid
          tableKey="safety-expirations"
          pathname={PATH}
          searchParams={sp}
          schema={EXPIRATIONS_SCHEMA}
          state={{ ...state, page }}
          columns={expirationColumns({ today, tz: session.timezone })}
          rows={rows}
          total={total}
          tabs={EXPIRATION_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key] }))}
          filters={EXPIRATION_FILTERS}
          prefs={prefs}
          pageSize={settings.pageSize}
          empty={empty}
          exportHref={gridHref(`${PATH}/export`, EXPIRATIONS_SCHEMA, state, { page: 1, id: null })}
        />
        {detail}
      </div>
      {dialog}
    </>
  );
}
