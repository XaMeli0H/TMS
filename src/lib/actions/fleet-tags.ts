"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertModule } from "@/lib/auth/guards";
import { assertRoom } from "@/lib/auth/room";
import { isTagColor, parseTagName } from "@/lib/fleet/tags";
import { isUuid } from "@/lib/shell/choices";
import { createClient } from "@/lib/supabase/server";

const MAX_TAGS_PER_TRUCK = 20;

function dbFail(what: string, error: { code?: string; message: string }): never {
  if (error.code === "23505") throw new ActionError("tag_name_taken");
  console.error(`[fleet-tags] ${what} failed:`, error.code, error.message);
  throw new ActionError("save_failed");
}

/** A new room-wide tag. A live name is unique in the room whatever its case (23505 becomes tag_name_taken). */
export async function createTruckTag(roomId: string, name: string, color: string): Promise<{ id: string }> {
  const s = await assertModule("trucks", "edit");
  assertRoom(s, roomId);
  const clean = parseTagName(name);
  if (clean === null || !isTagColor(color)) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase.from("truck_tags").insert({ organization_id: organizationId, name: clean, color }).select("id").single();
  if (error || !data) return dbFail("create", error ?? { message: "no row returned" });
  await recordAuditEvent({ organizationId, entityType: "truck_tag", entityId: data.id, action: "create", payload: { name: clean, color } });
  revalidatePath("/fleet");
  return { id: data.id };
}

export async function updateTruckTag(roomId: string, tagId: string, name: string, color: string): Promise<void> {
  const s = await assertModule("trucks", "edit");
  assertRoom(s, roomId);
  const clean = parseTagName(name);
  if (!isUuid(tagId) || clean === null || !isTagColor(color)) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("truck_tags")
    .update({ name: clean, color })
    .eq("id", tagId)
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    .select("id");
  if (error) return dbFail("update", error);
  if ((data ?? []).length !== 1) throw new ActionError("not_found");
  await recordAuditEvent({ organizationId, entityType: "truck_tag", entityId: tagId, action: "update", payload: { name: clean, color } });
  revalidatePath("/fleet");
}

/** Archives a tag; its links stay (a filter or a chip simply ignores an archived tag). */
export async function archiveTruckTag(roomId: string, tagId: string): Promise<void> {
  const s = await assertModule("trucks", "edit");
  assertRoom(s, roomId);
  if (!isUuid(tagId)) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("truck_tags")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", tagId)
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    .select("id");
  if (error) return dbFail("archive", error);
  if ((data ?? []).length !== 1) throw new ActionError("not_found");
  await recordAuditEvent({ organizationId, entityType: "truck_tag", entityId: tagId, action: "archive", payload: {} });
  revalidatePath("/fleet");
}

/**
 * Sets the tags of a truck. Links are never deleted (no delete grant): a new tag inserts a link, a tag that
 * was removed before revives its archived link, and a tag taken off archives its link.
 */
export async function setTruckTags(roomId: string, truckId: string, tagIds: string[]): Promise<void> {
  const s = await assertModule("trucks", "edit");
  assertRoom(s, roomId);
  if (!isUuid(truckId) || !Array.isArray(tagIds) || !tagIds.every((t) => isUuid(t))) throw new ActionError("invalid_input");
  const wanted = [...new Set(tagIds)];
  if (wanted.length > MAX_TAGS_PER_TRUCK) throw new ActionError("invalid_input");
  const organizationId = s.organization.id;
  const supabase = await createClient();

  const truck = await supabase.from("trucks").select("id").eq("id", truckId).eq("organization_id", organizationId).is("archived_at", null).maybeSingle();
  if (truck.error) return dbFail("truck read", truck.error);
  if (!truck.data) throw new ActionError("not_found");

  if (wanted.length > 0) {
    const tags = await supabase.from("truck_tags").select("id").eq("organization_id", organizationId).is("archived_at", null).in("id", wanted);
    if (tags.error) return dbFail("tags read", tags.error);
    if ((tags.data ?? []).length !== wanted.length) throw new ActionError("invalid_input");
  }

  const links = await supabase.from("truck_tag_links").select("tag_id, archived_at").eq("organization_id", organizationId).eq("truck_id", truckId);
  if (links.error) return dbFail("links read", links.error);
  const existing = new Map((links.data ?? []).map((l) => [l.tag_id, l.archived_at as string | null]));

  const toInsert = wanted.filter((id) => !existing.has(id));
  const toRevive = wanted.filter((id) => existing.get(id) != null);
  const toArchive = [...existing].filter(([id, archivedAt]) => archivedAt == null && !wanted.includes(id)).map(([id]) => id);

  // Saving the tags as they are changes nothing and leaves no empty "Tags" entry in the history.
  if (toInsert.length === 0 && toRevive.length === 0 && toArchive.length === 0) return;

  if (toInsert.length > 0) {
    // Two people adding the same tag at once: the later insert skips the link the other one made (on conflict do
    // nothing, which needs only the insert grant) instead of failing the whole save.
    const ins = await supabase
      .from("truck_tag_links")
      .upsert(toInsert.map((tag_id) => ({ organization_id: organizationId, truck_id: truckId, tag_id })), { onConflict: "organization_id,truck_id,tag_id", ignoreDuplicates: true });
    if (ins.error) return dbFail("link insert", ins.error);
  }
  if (toRevive.length > 0) {
    const rev = await supabase.from("truck_tag_links").update({ archived_at: null }).eq("organization_id", organizationId).eq("truck_id", truckId).in("tag_id", toRevive);
    if (rev.error) return dbFail("link revive", rev.error);
  }
  if (toArchive.length > 0) {
    const arc = await supabase.from("truck_tag_links").update({ archived_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("truck_id", truckId).in("tag_id", toArchive);
    if (arc.error) return dbFail("link archive", arc.error);
  }
  await recordAuditEvent({ organizationId, entityType: "truck", entityId: truckId, action: "tags", payload: { tag_ids: wanted } });
  revalidatePath("/fleet");
}
