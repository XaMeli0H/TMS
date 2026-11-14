// Teams (spec 5.6 "Парк"): drivers grouped under a manager. The table belongs
// to the drivers module. Pure: imported by client forms and the seed script.
import type { EntityTable } from "@/lib/masterdata/types";
import type { Team } from "@/types/database";

export const TEAMS_TABLE: EntityTable = {
  table: "teams",
  entityType: "team",
  constraints: { teams_name_active_key: "name", teams_manager_fk: "manager_member_id" },
};

type FieldLabel = { label: string; options?: readonly { value: string; label: string }[] };

/** Field labels, shared by the form, the detail panel and the change history. */
export const TEAM_FIELDS = {
  name: { label: "Name" },
  manager_member_id: { label: "Manager" },
} satisfies Record<keyof Omit<Team, "id" | "organization_id" | "archived_at" | "created_at" | "updated_at">, FieldLabel>;
