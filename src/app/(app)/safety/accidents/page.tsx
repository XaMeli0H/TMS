import type { Metadata } from "next";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { accidentColumns } from "@/components/safety/accident-columns";
import { renderAccidentDetail, renderAccidentForm } from "@/components/safety/accident-detail";
import { SafetySections } from "@/components/safety/safety-sections";
import { requireModule } from "@/lib/auth/guards";
import { ACCIDENT_LIST } from "@/lib/safety/list";
import { accidentFilters } from "@/lib/safety/queries";
import type { AccidentListRow } from "@/types/database";

export const metadata: Metadata = { title: "Accidents · Safety · TMS" };

/** Safety → Accidents (Phase 7): the room's accident log, open first. Guarded at safety view; New, Edit, Close, Reopen and Archive for safety edit. */
export default async function AccidentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // The driver filter's options are the drivers of the room's accidents: the room comes from the guard MasterListPage repeats.
  const session = await requireModule("safety", "view");
  return (
    <MasterListPage<AccidentListRow>
      module="safety"
      title="Safety"
      newLabel="New accident"
      pathname="/safety/accidents"
      tableKey="safety-accidents"
      spec={ACCIDENT_LIST}
      columns={accidentColumns}
      filters={await accidentFilters(session.organization.id)}
      searchParams={await searchParams}
      empty={{ title: "No accidents on file", body: "Record an accident to keep its details, outcome and costs in one place." }}
      recordLabel={(a) => (a.driver_name ? `Accident of ${a.driver_name}` : "Accident")}
      renderDetail={renderAccidentDetail}
      renderForm={renderAccidentForm}
      extraAction={<SafetySections active="accidents" />}
      phoneRow={<SafetySections active="accidents" phone />}
    />
  );
}
