import "server-only";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";

// The member picker of master-data forms (a team's manager, a driver's fleet
// manager): the active members of the active room, as the signed-in user sees
// them. RLS decides visibility (members of the caller's rooms; profiles of
// active members who share a room); the room filter decides which room.
// Phase 0's team queries (src/lib/team/queries.ts) live on another branch;
// once merged, the two can share one member query.

export interface MemberOption {
  value: string;
  label: string;
}

/**
 * Active members of `organizationId`: value = organization_members.id, label =
 * the member's profiles.full_name, else their title, else "Unnamed member";
 * sorted by label (case-insensitive), then id.
 */
export async function listMemberOptions(organizationId: string): Promise<MemberOption[]> {
  const supabase = await createClient();
  const members = await readAll<{ id: string; user_id: string; title: string | null }>((from, to) =>
    supabase
      .from("organization_members")
      .select("id, user_id, title")
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (members.length === 0) return [];

  const names = new Map<string, string>();
  const userIds = [...new Set(members.map((m) => m.user_id))];
  // Profiles are not room data (one per person); the ids come from the room-bound members above.
  for (let i = 0; i < userIds.length; i += 200) {
    const { data, error } = await supabase.from("profiles").select("id, full_name").in("id", userIds.slice(i, i + 200));
    if (error) {
      console.error("[members] profiles read failed:", error.code, error.message);
      throw new Error("member options failed");
    }
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) if (p.full_name?.trim()) names.set(p.id, p.full_name.trim());
  }

  return members
    .map((m) => ({ value: m.id, label: names.get(m.user_id) ?? (m.title?.trim() || "Unnamed member") }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}
