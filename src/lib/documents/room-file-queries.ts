import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import type { RoomFileListRow } from "@/types/database";
import type { RoomFileOwner } from "./room-file-paths";

const OWNER_COLUMN = { truck: "truck_id", trailer: "trailer_id", accident: "accident_id" } as const;

/**
 * The live files of one owner in the session's room, newest first (read in
 * pages, order ending in the unique id). The company's files are the room's
 * files with no truck, trailer or accident. Throws on a failed read.
 */
export async function listRoomFiles(organizationId: string, owner: RoomFileOwner): Promise<RoomFileListRow[]> {
  const supabase = await createClient();
  return readAll<RoomFileListRow>((from, to) => {
    let q = supabase
      .from("room_file_list")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("owner_type", owner.type)
      .is("archived_at", null);
    if (owner.type !== "company") q = q.eq(OWNER_COLUMN[owner.type], owner.id);
    return q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
  });
}
