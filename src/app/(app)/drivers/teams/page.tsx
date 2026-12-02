import type { Metadata } from "next";
import Link from "next/link";
import { MasterListPage } from "@/components/masterdata/master-list-page";
import { teamColumns } from "@/components/teams/team-columns";
import { renderTeamDetail, renderTeamForm } from "@/components/teams/team-detail";
import { buttonClass } from "@/components/ui/button";
import { TEAM_LIST } from "@/lib/teams/list";
import type { TeamListRow } from "@/types/database";

export const metadata: Metadata = { title: "Teams · TMS" };

export default async function TeamsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <MasterListPage<TeamListRow>
      module="drivers"
      title="Teams"
      newLabel="New team"
      pathname="/drivers/teams"
      tableKey="teams"
      spec={TEAM_LIST}
      columns={teamColumns}
      searchParams={await searchParams}
      empty={{ title: "No teams yet", body: "Group drivers into teams, each with a manager." }}
      recordLabel={(t) => t.name}
      renderDetail={renderTeamDetail}
      renderForm={renderTeamForm}
      extraAction={
        <Link href="/drivers" className={buttonClass("secondary")}>
          Drivers
        </Link>
      }
    />
  );
}
