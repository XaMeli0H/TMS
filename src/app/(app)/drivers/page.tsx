import type { Metadata } from "next";
import Link from "next/link";
import { driverColumns } from "@/components/drivers/driver-columns";
import { ReassignButton } from "@/components/dispatchers/reassign-dialog";
import { renderDriverDetail, renderDriverForm } from "@/components/drivers/driver-detail";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { buttonClass } from "@/components/ui/button";
import { requireModule } from "@/lib/auth/guards";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { listDispatcherOptions } from "@/lib/dispatchers/queries";
import { driverFilters } from "@/lib/drivers/filters";
import { DRIVER_LIST } from "@/lib/drivers/list";
import type { DriverListRow } from "@/types/database";

export const metadata: Metadata = { title: "Drivers · TMS" };

export default async function DriversPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The team filter's options are the room's teams: the room comes from the guard MasterListPage repeats.
  const session = await requireModule("drivers", "view");
  const organizationId = session.organization.id;
  // Dispatchers Task 6: "Change dispatcher" for the checked drivers, with the drivers edit right only.
  const canEdit = hasModuleAccess(session, "drivers", "edit");
  const [filters, members] = await Promise.all([driverFilters(organizationId), canEdit ? listDispatcherOptions(organizationId) : []]);
  return (
    <MasterListPage<DriverListRow>
      module="drivers"
      title="Drivers"
      newLabel="New driver"
      pathname="/drivers"
      tableKey="drivers"
      spec={DRIVER_LIST}
      columns={driverColumns}
      filters={filters}
      searchParams={await searchParams}
      empty={{ title: "No drivers yet", body: "Add your first driver to assign trucks and loads." }}
      recordLabel={(d) => `${d.first_name} ${d.last_name}`}
      renderDetail={renderDriverDetail}
      renderForm={renderDriverForm}
      selection={{ label: (d) => `${d.first_name} ${d.last_name}`, bar: <ReassignButton kind="drivers" members={members} canMoveLoads={hasModuleAccess(session, "loads", "edit")} /> }}
      extraAction={
        <Link href="/drivers/teams" className={buttonClass("secondary")}>
          Teams
        </Link>
      }
    />
  );
}
