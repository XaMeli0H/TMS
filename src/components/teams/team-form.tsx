"use client";

import { EntityForm, formHelpers } from "@/components/masterdata/entity-form";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { saveTeam } from "@/lib/actions/teams";
import { TEAM_FIELDS } from "@/lib/teams/model";
import type { TeamListRow } from "@/types/database";

type Option = { value: string; label: string };

/** Create (`row` null) or edit a team: a name and, optionally, a manager among the room's active members. */
export function TeamForm({ row, closeHref, members }: { row: TeamListRow | null; closeHref: string; members: Option[] }) {
  // A manager deactivated since stays selectable on this team's edit, under the name the viewer could see.
  const managers =
    row?.manager_member_id && !members.some((m) => m.value === row.manager_member_id)
      ? [...members, { value: row.manager_member_id, label: row.manager_name ?? "Inactive member" }]
      : members;
  return (
    <EntityForm action={saveTeam} title={row ? `Edit team ${row.name}` : "New team"} closeHref={closeHref} returnTo={closeHref} id={row?.id} updatedAt={row?.updated_at}>
      {(s) => {
        const f = formHelpers(s, row);
        return (
          <>
            <Field label={TEAM_FIELDS.name.label} name="name" error={f.error("name")}>
              <Input name="name" defaultValue={f.value("name")} required maxLength={100} autoComplete="off" />
            </Field>
            <Field label={TEAM_FIELDS.manager_member_id.label} name="manager_member_id" error={f.error("manager_member_id")}>
              <Select name="manager_member_id" defaultValue={f.value("manager_member_id")}>
                <option value="">—</option>
                {managers.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        );
      }}
    </EntityForm>
  );
}
