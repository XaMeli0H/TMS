import type { Metadata } from "next";
import Link from "next/link";
import { driverColumns } from "@/components/drivers/driver-columns";
import { renderDriverDetail, renderDriverForm } from "@/components/drivers/driver-detail";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { buttonClass } from "@/components/ui/button";
import { requireModule } from "@/lib/auth/guards";
import { driverFilters } from "@/lib/drivers/filters";
import { DRIVER_LIST } from "@/lib/drivers/list";
import type { DriverListRow } from "@/types/database";

export const metadata: Metadata = { title: "Drivers · TMS" };

export default async function DriversPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The team filter's options are the room's teams: the room comes from the guard MasterListPage repeats.
  const session = await requireModule("drivers", "view");
  return (
    <MasterListPage<DriverListRow>
      module="drivers"
      title="Drivers"
      newLabel="New driver"
      pathname="/drivers"
      tableKey="drivers"
      spec={DRIVER_LIST}
      columns={driverColumns}
      filters={await driverFilters(session.organization.id)}
      searchParams={await searchParams}
      empty={{ title: "No drivers yet", body: "Add your first driver to assign trucks and loads." }}
      renderDetail={renderDriverDetail}
      renderForm={renderDriverForm}
      extraAction={
        <Link href="/drivers/teams" className={buttonClass("secondary")}>
          Teams
        </Link>
      }
    />
  );
}
