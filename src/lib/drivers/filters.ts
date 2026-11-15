import "server-only";
import type { FilterDef } from "@/lib/grid/types";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { DRIVER_TYPES } from "./model";

// Filters of /drivers and its export (one list for both, so the grid schema
// and the URL state agree): the driver type, and the team, whose options are
// the room's live teams read from the database.

export interface TeamOption {
  value: string;
  label: string;
}

/** Live (non-archived) teams of `organizationId`, by name: the team filter's and the driver form's options. */
export async function listTeamOptions(organizationId: string): Promise<TeamOption[]> {
  const supabase = await createClient();
  const rows = await readAll<{ id: string; name: string }>((from, to) =>
    supabase
      .from("teams")
      .select("id, name")
      .eq("organization_id", organizationId)
      .is("archived_at", null)
      .order("name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  return rows.map((t) => ({ value: t.id, label: t.name }));
}

/** The drivers list's filters in the room `organizationId`: type (enum) and team (enum of the room's live teams, value id, label name). */
export async function driverFilters(organizationId: string): Promise<FilterDef[]> {
  return [
    { key: "driver_type", label: "Type", type: "enum", options: DRIVER_TYPES.map((o) => ({ ...o })) },
    { key: "team", label: "Team", type: "enum", options: await listTeamOptions(organizationId) },
  ];
}
