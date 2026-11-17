import type { Metadata } from "next";
import { MaintenanceScreen } from "@/components/maintenance/maintenance-screen";
import { RepairCard } from "@/components/maintenance/repair-card";
import { RepairForm } from "@/components/maintenance/repair-form";
import { MissingRecordPanel } from "@/components/shell/detail-panel";
import { NewRecordLink, TopBar } from "@/components/shell/top-bar";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { todayIn } from "@/lib/format/datetime";
import { getRepairEvents, getRepairOrder, getRepairOrders, getRepairTabCounts, getRepairTotals, getRepairUnits } from "@/lib/maintenance/queries";
import { maintenanceHref, parseMaintenancePanel, parseMaintenanceState } from "@/lib/maintenance/screen";

export const metadata: Metadata = { title: "Maintenance · TMS" };

/**
 * Maintenance (Phase 8): the room's repair orders by tab, with search,
 * filters, the tab's totals and the CSV export; a repair order's card
 * (`?id=`); the report and edit forms (`?new=1[&for=<unit>]`, `?edit=<id>`).
 * Guarded at maintenance view; Report a problem, Edit and the state controls
 * show for maintenance edit only. Every read is bound to the active room
 * (src/lib/maintenance/queries.ts).
 */
export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireModule("maintenance", "view");
  const sp = await searchParams;
  const state = parseMaintenanceState(sp);
  const panel = parseMaintenancePanel(sp);
  const organizationId = session.organization.id;
  const today = todayIn(session.timezone);
  const canEdit = hasModuleAccess(session, "maintenance", "edit");
  const editing = canEdit ? panel.edit : null;
  const [counts, totals, data, units, card, events, edited] = await Promise.all([
    getRepairTabCounts(organizationId, state),
    getRepairTotals(organizationId, state),
    getRepairOrders(organizationId, state),
    getRepairUnits(organizationId),
    panel.id ? getRepairOrder(organizationId, panel.id) : Promise.resolve(null),
    panel.id ? getRepairEvents(organizationId, panel.id) : Promise.resolve([]),
    editing ? getRepairOrder(organizationId, editing) : Promise.resolve(null),
  ]);
  const listHref = maintenanceHref(state);
  const closeForm = panel.id ? maintenanceHref(state, {}, { id: panel.id }) : listHref;
  const unitHref = (type: "truck" | "trailer", id: string) =>
    hasModuleAccess(session, type === "truck" ? "trucks" : "trailers", "view") ? `/${type === "truck" ? "trucks" : "trailers"}?id=${id}` : null;

  return (
    <>
      {/* Phone: Report a problem moves from the list's bar to the top bar ("+ Report"); from 768px up the bar keeps it. */}
      <TopBar
        title="Maintenance"
        action={
          canEdit ? (
            <span className="md:hidden">
              <NewRecordLink href={maintenanceHref(state, {}, { new: true })} label="Report a problem" short="Report" />
            </span>
          ) : undefined
        }
      />
      <div className="flex min-h-0 flex-1">
        <MaintenanceScreen state={{ ...state, page: data.page }} counts={counts} totals={totals} data={data} units={units} canEdit={canEdit} today={today} selectedId={panel.id} />
        {panel.id ? (
          card ? (
            <RepairCard
              r={card}
              events={events}
              canEdit={canEdit}
              closeHref={listHref}
              editHref={maintenanceHref(state, {}, { id: card.id, edit: card.id })}
              unitHref={unitHref(card.unit_type, card.unit_id)}
              today={today}
              tz={session.displayTimezone}
            />
          ) : (
            <MissingRecordPanel key="missing" closeHref={listHref} />
          )
        ) : null}
      </div>
      {canEdit && panel.new ? <RepairForm row={null} units={units} unit={panel.for} closeHref={closeForm} returnTo={listHref} today={today} /> : null}
      {edited && edited.status !== "cancelled" ? <RepairForm row={edited} units={units} unit="" closeHref={closeForm} returnTo={listHref} today={today} /> : null}
    </>
  );
}
