import "server-only";
import { requirePlatform } from "@/lib/auth/guards";
import { pageRange, PAGE_SIZE } from "@/lib/grid/query";
import type { GridState } from "@/lib/grid/types";
import type { ModuleKey } from "@/lib/rights/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Organization } from "@/types/database";
import type { RoomRow } from "./rooms";

// Cross-room reads of the platform area (spec 5.3). This is the one place that
// is exempt, by design, from "every read is bound to the active room"
// (AGENTS.md): the rooms screen lists every room. The exemption is kept narrow:
// every function here calls requirePlatform() itself before it reads (the
// pages call it too), reads through the service client, and pages with an
// explicit order. Member counts are counted in the database
// (platform_room_list, migration 0001d); no member row is loaded.

type ListRow = {
  id: string;
  name: string;
  timezone: string;
  enabled_modules: ModuleKey[];
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  member_count: number;
  module_count: number;
  total_count: number;
};

function failed(what: string, message: string): never {
  // The page's error boundary offers a retry; the cause stays in the server log.
  throw new Error(`platform rooms: ${what}: ${message}`);
}

function toRow(r: ListRow): RoomRow {
  return {
    id: r.id,
    name: r.name,
    timezone: r.timezone,
    enabledModules: r.enabled_modules,
    memberCount: Number(r.member_count),
    moduleCount: Number(r.module_count),
    status: r.archived_at ? "archived" : "active",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * One page of the rooms grid (PAGE_SIZE rows) for the state's tab, search and
 * sort, with the total of the filtered list. Ordered by the chosen column, then
 * name, then id, so pages never overlap.
 */
export async function listRooms(state: GridState): Promise<{ rows: RoomRow[]; total: number }> {
  await requirePlatform();
  const svc = createAdminClient();
  const range = pageRange(state.page);
  const args = {
    p_archived: state.tab === "archived",
    p_q: state.q,
    p_sort: state.sort?.key ?? "name",
    p_desc: state.sort?.dir === "desc",
    p_limit: PAGE_SIZE,
  };
  const { data, error } = await svc.rpc("platform_room_list", { ...args, p_offset: range.from });
  if (error) failed("list", error.message);
  const rows = (data ?? []) as ListRow[];
  if (rows.length > 0) return { rows: rows.map(toRow), total: Number(rows[0].total_count) };
  if (range.from === 0) return { rows: [], total: 0 };
  // A page past the end (an old link): no rows carry the total, so ask for it with the first row.
  const first = await svc.rpc("platform_room_list", { ...args, p_limit: 1, p_offset: 0 });
  if (first.error) failed("count", first.error.message);
  const head = ((first.data ?? []) as ListRow[])[0];
  return { rows: [], total: head ? Number(head.total_count) : 0 };
}

/** Rooms per tab, for the tab labels. */
export async function roomTabCounts(): Promise<{ active: number; archived: number }> {
  await requirePlatform();
  const svc = createAdminClient();
  const [live, archived] = await Promise.all([
    svc.from("organizations").select("id", { count: "exact", head: true }).is("archived_at", null),
    svc.from("organizations").select("id", { count: "exact", head: true }).not("archived_at", "is", null),
  ]);
  const error = live.error ?? archived.error;
  if (error) failed("tab counts", error.message);
  return { active: live.count ?? 0, archived: archived.count ?? 0 };
}

export type RoomDetail = Organization & { memberCount: number; ownerCount: number };

/** One room by id (archived or not) for the detail panel, or null. `id` must be a validated uuid. */
export async function getRoom(id: string): Promise<RoomDetail | null> {
  await requirePlatform();
  const svc = createAdminClient();
  const [room, members, owners] = await Promise.all([
    svc.from("organizations").select("*").eq("id", id).maybeSingle(),
    svc.from("organization_members").select("id", { count: "exact", head: true }).eq("organization_id", id).eq("is_active", true),
    svc.from("organization_members").select("id", { count: "exact", head: true }).eq("organization_id", id).eq("is_active", true).eq("is_owner", true),
  ]);
  const error = room.error ?? members.error ?? owners.error;
  if (error) failed("room", error.message);
  if (!room.data) return null;
  return { ...(room.data as Organization), memberCount: members.count ?? 0, ownerCount: owners.count ?? 0 };
}
