import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { LoadDocumentMime, RoomFileKind } from "@/types/database";
import { SNIFF_BYTES } from "./file-check";
import { readHead } from "./read-head";
import { isRoomFilePathFor, type RoomFileOwner } from "./room-file-paths";

// The service-key side of a room file upload (migration 0035), as storage.ts is
// for load documents: no client may write the room-files bucket or call
// room_file_add. The server signs the upload URL, reads the stored object and
// files it, each step only after the calling action's own guard
// (src/lib/actions/room-files.ts). Every function takes the session's room and
// the owner and works only on object names inside them
// (`<room>/<owner type>/<owner id>/<file>.<ext>`). The service client never
// leaves this file. Allowed to import createAdminClient by AGENTS.md
// (src/lib/documents/).

type DbError = { code?: string; message: string };

const logFailure = (what: string, e: { message?: string } | null | undefined) => console.error(`[room-files] ${what} failed:`, e?.message ?? "unknown");

/** A one-time upload URL for `path` (valid two hours, storage's fixed term), or null when it cannot be signed. */
export async function signRoomFileUpload(organizationId: string, owner: RoomFileOwner, path: string): Promise<{ signedUrl: string } | null> {
  if (!isRoomFilePathFor(path, organizationId, owner)) return null;
  const { data, error } = await createAdminClient().storage.from("room-files").createSignedUploadUrl(path);
  if (error || !data) {
    logFailure("sign upload", error);
    return null;
  }
  return { signedUrl: data.signedUrl };
}

/** What storage holds at `path`: its size, recorded type and first bytes; null when there is no object (or it cannot be read). */
export async function readStoredRoomFile(organizationId: string, owner: RoomFileOwner, path: string): Promise<{ size: number; contentType: string | null; head: Uint8Array } | null> {
  if (!isRoomFilePathFor(path, organizationId, owner)) return null;
  const bucket = createAdminClient().storage.from("room-files");
  const info = await bucket.info(path);
  if (info.error || !info.data) return null;
  const size = Number(info.data.size);
  const contentType = typeof info.data.contentType === "string" ? info.data.contentType : null;
  const signed = await bucket.createSignedUrl(path, 60);
  if (signed.error || !signed.data) {
    logFailure("sign read", signed.error);
    return null;
  }
  const head = await readHead(signed.data.signedUrl, SNIFF_BYTES);
  if (!head) {
    logFailure("read head", null);
    return null;
  }
  return { size, contentType, head };
}

/**
 * Removes the object at `path` unless a file row names it: an upload that was
 * refused or never filed. Returns whether it is gone. The decision is the
 * database's (room_file_object_release): under the object row's lock it checks
 * that no file names the path and marks the object so it can no longer be
 * filed; only then is it removed. A path outside the owner's folder, or a
 * failed decision, removes nothing.
 */
export async function removeUnfiledRoomFile(organizationId: string, owner: RoomFileOwner, path: string): Promise<boolean> {
  if (!isRoomFilePathFor(path, organizationId, owner)) return false;
  const admin = createAdminClient();
  const released = await admin.rpc("room_file_object_release", { p_org: organizationId, p_owner_type: owner.type, p_owner_id: owner.id, p_path: path });
  if (released.error) {
    logFailure("release", released.error);
    return false;
  }
  if (released.data !== true) return false;
  const { error } = await admin.storage.from("room-files").remove([path]);
  if (error) {
    logFailure("remove", error);
    return false;
  }
  return true;
}

/** How many unfiled objects one sweep removes at most. */
export const ROOM_FILE_SWEEP_BATCH = 20;

/** The sweep of one owner's folder: objects older than two hours that no file names are released and removed, at most ROOM_FILE_SWEEP_BATCH. Never throws; returns how many were removed. */
export async function sweepUnfiledRoomFiles(organizationId: string, owner: RoomFileOwner): Promise<number> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("room_file_objects_sweep", { p_org: organizationId, p_owner_type: owner.type, p_owner_id: owner.id, p_limit: ROOM_FILE_SWEEP_BATCH });
    if (error) {
      logFailure("sweep", error);
      return 0;
    }
    const names = ((data ?? []) as string[]).filter((p) => isRoomFilePathFor(p, organizationId, owner));
    if (names.length === 0) return 0;
    const removed = await admin.storage.from("room-files").remove(names);
    if (removed.error) {
      logFailure("sweep remove", removed.error);
      return 0;
    }
    return names.length;
  } catch (e) {
    logFailure("sweep", e instanceof Error ? e : null);
    return 0;
  }
}

/** room_file_add (service role) on behalf of `actorId`: the new file's id, or the database error. A path outside the owner's folder is refused here too. */
export async function fileRoomFile(
  organizationId: string,
  actorId: string,
  doc: { owner: RoomFileOwner; kind: RoomFileKind; path: string; name: string; size: number; mime: LoadDocumentMime },
): Promise<{ id: string } | { error: DbError }> {
  if (!isRoomFilePathFor(doc.path, organizationId, doc.owner)) return { error: { code: "P0001", message: "invalid_input" } };
  const { data, error } = await createAdminClient().rpc("room_file_add", {
    p_org: organizationId,
    p_actor: actorId,
    p_owner_type: doc.owner.type,
    p_owner_id: doc.owner.id,
    p_kind: doc.kind,
    p_file_path: doc.path,
    p_original_name: doc.name,
    p_size_bytes: doc.size,
    p_mime: doc.mime,
  });
  if (error) return { error };
  return { id: data as string };
}
