import Link from "next/link";
import type { ReactNode } from "react";
import { ArchiveControl } from "@/components/masterdata/archive-control";
import { AuditFeed } from "@/components/masterdata/audit-feed";
import { DetailSection, KeyValues } from "@/components/masterdata/detail-blocks";
import type { DetailCtx, FormCtx } from "@/components/masterdata/master-list-page";
import { StatusLabel } from "@/components/masterdata/status-label";
import { DetailPanel } from "@/components/shell/detail-panel";
import { buttonClass } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { setTeamArchived } from "@/lib/actions/teams";
import { DRIVER_STATUSES, driverName } from "@/lib/drivers/model";
import { listMemberOptions } from "@/lib/masterdata/member-options";
import { createClient } from "@/lib/supabase/server";
import { TEAM_LIST } from "@/lib/teams/list";
import { TEAM_FIELDS, TEAMS_TABLE } from "@/lib/teams/model";
import type { Driver, TeamListRow } from "@/types/database";
import { TeamForm } from "./team-form";
import { memberReferenceName } from "@/lib/masterdata/references";

/** The panel lists at most this many drivers, then says how many more. */
const DRIVERS_SHOWN = 100;

/** One team of the active room from team_list, or null: another room's team is not found. */
async function loadTeam(id: string, organizationId: string): Promise<TeamListRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("team_list").select(TEAM_LIST.select).eq("id", id).eq("organization_id", organizationId).maybeSingle();
  if (error) {
    console.error("[teams] load failed:", error.code, error.message);
    throw new Error("team load failed");
  }
  return (data as unknown as TeamListRow | null) ?? null;
}

type TeamDriver = Pick<Driver, "id" | "first_name" | "last_name" | "driver_number" | "status">;

/** The team's live drivers in the active room, by last name: the first DRIVERS_SHOWN and the total. */
async function loadTeamDrivers(teamId: string, organizationId: string): Promise<{ rows: TeamDriver[]; total: number }> {
  const supabase = await createClient();
  const { data, error, count } = await supabase
    .from("drivers")
    .select("id, first_name, last_name, driver_number, status", { count: "exact" })
    .eq("organization_id", organizationId)
    .eq("team_id", teamId)
    .is("archived_at", null)
    .order("last_name", { ascending: true })
    .order("first_name", { ascending: true })
    .order("id", { ascending: true })
    .range(0, DRIVERS_SHOWN - 1);
  if (error) {
    console.error("[teams] drivers load failed:", error.code, error.message);
    throw new Error("team drivers load failed");
  }
  return { rows: (data ?? []) as TeamDriver[], total: count ?? 0 };
}

/** The team's DetailPanel for `?id=`: Details, Drivers (live ones, linked to /drivers), Changes. */
export async function renderTeamDetail(id: string, c: DetailCtx): Promise<ReactNode> {
  const t = await loadTeam(id, c.organizationId);
  if (!t) return null;
  const { rows, total } = await loadTeamDrivers(t.id, c.organizationId);
  const archived = t.archived_at !== null;
  return (
    <DetailPanel
      key={t.id}
      title={
        <>
          <span className="truncate">{t.name}</span>
          {archived ? <Pill tone="neutral">Archived</Pill> : null}
        </>
      }
      closeHref={c.closeHref}
      footer={
        c.canEdit ? (
          <>
            {!archived ? (
              <Link href={c.href({ edit: t.id, new: null })} scroll={false} className={buttonClass("primary")}>
                Edit
              </Link>
            ) : null}
            <ArchiveControl id={t.id} archived={archived} action={setTeamArchived.bind(null, c.organizationId)} entity="team" name={t.name} table={TEAMS_TABLE} c={c} />
          </>
        ) : undefined
      }
    >
      <DetailSection title="Details">
        <KeyValues
          rows={[
            { label: TEAM_FIELDS.manager_member_id.label, value: memberReferenceName(t.manager_member_id, t.manager_name) ?? <span className="text-muted">—</span> },
            { label: "Drivers", value: t.driver_count },
          ]}
        />
      </DetailSection>
      <DetailSection title="Drivers">
        {rows.length === 0 ? (
          <p className="m-0 text-muted">No drivers in this team.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-[5px] p-0">
            {rows.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3">
                <Link href={`/drivers?tab=all&id=${d.id}`} className="min-w-0 truncate">
                  {driverName(d)} <span className="text-muted">{d.driver_number}</span>
                </Link>
                <StatusLabel value={d.status} options={DRIVER_STATUSES} />
              </li>
            ))}
            {total > rows.length ? <li className="text-muted">{`And ${total - rows.length} more`}</li> : null}
          </ul>
        )}
      </DetailSection>
      <AuditFeed organizationId={c.organizationId} entityType={TEAMS_TABLE.entityType} entityId={t.id} tz={c.displayTz} fields={TEAM_FIELDS} />
    </DetailPanel>
  );
}

/** The create/edit dialog with the room's active members as managers; an edit of a team that is gone or archived renders nothing. */
export async function renderTeamForm(mode: { kind: "new" } | { kind: "edit"; id: string }, c: FormCtx): Promise<ReactNode> {
  const [row, members] = await Promise.all([mode.kind === "edit" ? loadTeam(mode.id, c.organizationId) : Promise.resolve(null), listMemberOptions(c.organizationId)]);
  if (mode.kind === "edit" && (!row || row.archived_at !== null)) return null;
  return <TeamForm row={row} closeHref={c.closeHref} members={members} />;
}
