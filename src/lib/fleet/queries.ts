import "server-only";
import { hasModuleAccess } from "@/lib/auth/module-access";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { roomYardOptions } from "@/lib/zones/queries";
import type { FleetOption } from "@/types/database";
import type { FleetListLayout, FleetOptionKind, FleetPickOption } from "./options";

// Reads of the room's own trailer types and ownership names (0032), as the
// signed-in user: members who see trucks or trailers, and room admins, read
// them (RLS). Every read names the active room.

const COLUMNS = "id, organization_id, kind, label, archived_at, created_at, updated_at";

/** The room's options of `kind` (every kind without one): live first, each part by label. */
export async function listFleetOptions(organizationId: string, kind?: FleetOptionKind): Promise<FleetOption[]> {
  const supabase = await createClient();
  const rows = await readAll<FleetOption>((from, to) => {
    let q = supabase.from("fleet_options").select(COLUMNS).eq("organization_id", organizationId);
    if (kind) q = q.eq("kind", kind);
    return q.order("label").order("id").range(from, to) as unknown as PromiseLike<{ data: FleetOption[] | null; error: { message: string } | null }>;
  });
  return [...rows.filter((r) => r.archived_at === null), ...rows.filter((r) => r.archived_at !== null)];
}

/** The room's order and hidden built-in names of one list (0045), by position then entry. */
export async function listFleetLayout(organizationId: string, kind: FleetOptionKind): Promise<FleetListLayout> {
  const supabase = await createClient();
  return readAll<{ entry: string; position: number; hidden: boolean }>((from, to) =>
    supabase
      .from("fleet_list_entries")
      .select("entry, position, hidden")
      .eq("organization_id", organizationId)
      .eq("kind", kind)
      .order("position")
      .order("entry")
      .range(from, to) as unknown as PromiseLike<{ data: { entry: string; position: number; hidden: boolean }[] | null; error: { message: string } | null }>,
  );
}

/**
 * Both lists of the room in one read, as the trailer pickers and filters need them, and the
 * room's live yards (0041) read alongside for a session with Places view in this room (`homeYard`:
 * the form offers Home yard only then). Without it there is no yards read and `yards` is empty:
 * RLS would show a platform admin the places of a room with Places switched off, which the
 * room's own members do not see (hasModuleAccess).
 */
export async function roomFleetPickOptions(organizationId: string): Promise<{ trailerTypes: FleetPickOption[]; ownership: FleetPickOption[]; trailerTypeLayout: FleetListLayout; ownershipLayout: FleetListLayout; yards: FleetPickOption[]; homeYard: boolean }> {
  const s = await getSessionContext();
  const homeYard = s !== null && s.organization?.id === organizationId && hasModuleAccess(s, "places");
  const [all, yards, trailerTypeLayout, ownershipLayout] = await Promise.all([
    listFleetOptions(organizationId),
    homeYard ? roomYardOptions(organizationId) : [],
    listFleetLayout(organizationId, "trailer_type"),
    listFleetLayout(organizationId, "ownership"),
  ]);
  const pick = (kind: FleetOptionKind) => all.filter((o) => o.kind === kind).map((o) => ({ id: o.id, label: o.label, archived: o.archived_at !== null }));
  return { trailerTypes: pick("trailer_type"), ownership: pick("ownership"), trailerTypeLayout, ownershipLayout, yards, homeYard };
}

/** The pickers' and filters' view of the room's options of `kind`. */
export async function fleetPickOptions(organizationId: string, kind: FleetOptionKind): Promise<FleetPickOption[]> {
  return (await listFleetOptions(organizationId, kind)).map((o) => ({ id: o.id, label: o.label, archived: o.archived_at !== null }));
}
