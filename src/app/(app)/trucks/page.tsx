import type { Metadata } from "next";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { truckColumns } from "@/components/trucks/truck-columns";
import { renderTruckDetail, renderTruckForm } from "@/components/trucks/truck-detail";
import { TRUCK_FILTERS, TRUCK_LIST } from "@/lib/trucks/list";
import type { Truck } from "@/types/database";

export const metadata: Metadata = { title: "Trucks · TMS" };

export default async function TrucksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <MasterListPage<Truck>
      module="trucks"
      title="Trucks"
      newLabel="New truck"
      pathname="/trucks"
      tableKey="trucks"
      spec={TRUCK_LIST}
      columns={truckColumns}
      filters={TRUCK_FILTERS}
      searchParams={await searchParams}
      empty={{ title: "No trucks yet", body: "Add your first truck to assign it to drivers and loads." }}
      renderDetail={renderTruckDetail}
      renderForm={renderTruckForm}
    />
  );
}
