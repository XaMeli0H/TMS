import type { Metadata } from "next";
import { BulkStatusBar } from "@/components/masterdata/bulk-status-bar";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { truckColumns } from "@/components/trucks/truck-columns";
import { renderTruckDetail, renderTruckForm } from "@/components/trucks/truck-detail";
import { requireModule } from "@/lib/auth/guards";
import { fleetPickOptions } from "@/lib/fleet/queries";
import { TRUCK_LIST, truckFilters } from "@/lib/trucks/list";
import { TRUCK_STATUSES } from "@/lib/trucks/model";
import type { TruckListRow } from "@/types/database";

export const metadata: Metadata = { title: "Trucks · TMS" };

export default async function TrucksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The ownership filter lists the room's own names (0032): the room comes from the guard MasterListPage repeats.
  const session = await requireModule("trucks", "view");
  return (
    <MasterListPage<TruckListRow>
      module="trucks"
      title="Trucks"
      newLabel="New truck"
      pathname="/trucks"
      tableKey="trucks"
      spec={TRUCK_LIST}
      columns={truckColumns}
      filters={truckFilters(await fleetPickOptions(session.organization.id, "ownership"))}
      searchParams={await searchParams}
      empty={{ title: "No trucks yet", body: "Add your first truck to assign it to drivers and loads." }}
      selection={{ label: (r) => `Truck ${r.unit_number}`, bar: <BulkStatusBar entity="trucks" options={TRUCK_STATUSES} /> }}
      recordLabel={(t) => `Truck ${t.unit_number}`}
      renderDetail={renderTruckDetail}
      renderForm={renderTruckForm}
    />
  );
}
