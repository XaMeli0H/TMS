import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { LoadDocumentKind, LoadDocumentMime, UploadLinkResolved } from "@/types/database";
import { checkFile, SNIFF_BYTES } from "./file-check";
import { documentPath, isDocumentPathFor } from "./paths";
import { planFile } from "./upload-plan";
import { readHead } from "./read-head";

// The service-key side of an office upload (Phase 4 review, ruling 1). No
// client may write the load-documents bucket or call document_add: the server
// signs the upload URL, reads the stored object, and files it, each step only
// after the calling action's own guard (src/lib/actions/documents.ts). Every
// function takes the session's room and works only on object names inside it
// (`<room>/<load>/<file>.<ext>`). The service client never leaves this file.
// Allowed to import createAdminClient by AGENTS.md (src/lib/documents/).

type DbError = { code?: string; message: string };

/** Logs a storage or database failure without the object name's ids beyond the room's own. */
const logFailure = (what: string, e: { message?: string } | null | undefined) => console.error(`[documents] ${what} failed:`, e?.message ?? "unknown");

/** A one-time upload URL for `path` (valid two hours, storage's fixed term), or null when it cannot be signed. */
export async function signDocumentUpload(organizationId: string, loadId: string, path: string): Promise<{ signedUrl: string } | null> {
  if (!isDocumentPathFor(path, organizationId, loadId)) return null;
  const { data, error } = await createAdminClient().storage.from("load-documents").createSignedUploadUrl(path);
  if (error || !data) {
    logFailure("sign upload", error);
    return null;
  }
  return { signedUrl: data.signedUrl };
}

/** What storage holds at `path`: its size, recorded type and first bytes; null when there is no object (or it cannot be read). */
export async function readStoredObject(organizationId: string, loadId: string, path: string): Promise<{ size: number; contentType: string | null; head: Uint8Array } | null> {
  if (!isDocumentPathFor(path, organizationId, loadId)) return null;
  const bucket = createAdminClient().storage.from("load-documents");
  const info = await bucket.info(path);
  if (info.error || !info.data) return null;
  const size = Number(info.data.size);
  const contentType = typeof info.data.contentType === "string" ? info.data.contentType : null;
  // The first bytes only: a ranged read through a short-lived signed URL, cut after SNIFF_BYTES even if storage
  // ignores the range.
  const signed = await bucket.createSignedUrl(path, 60);
  if (signed.error || !signed.data) {
    logFailure("sign read", signed.error);
    return null;
  }
  // Bounded and with a deadline; the body is released without waiting (read-head.ts says why).
  const head = await readHead(signed.data.signedUrl, SNIFF_BYTES);
  if (!head) {
    logFailure("read head", null);
    return null;
  }
  return { size, contentType, head };
}

/**
 * Removes the object at `path` unless a document names it: an upload that was
 * refused or never filed. Returns whether it is gone. The decision is the
 * database's (document_object_release, Phase 4 review, ruling 2): under the
 * object row's lock it checks that no document names the path and marks the
 * object so it can no longer be filed; only then is it removed. A path
 * outside the room's load, or a failed decision, removes nothing.
 */
export async function removeUnfiledObject(organizationId: string, loadId: string, path: string): Promise<boolean> {
  if (!isDocumentPathFor(path, organizationId, loadId)) return false;
  const admin = createAdminClient();
  const released = await admin.rpc("document_object_release", { p_org: organizationId, p_load: loadId, p_path: path });
  if (released.error) {
    logFailure("release", released.error);
    return false;
  }
  if (released.data !== true) return false;
  const { error } = await admin.storage.from("load-documents").remove([path]);
  if (error) {
    logFailure("remove", error);
    return false;
  }
  return true;
}

/** How many unfiled objects one sweep removes at most. */
export const SWEEP_BATCH = 20;

/**
 * The sweep of one load's folder (Phase 4 review, ruling 1), run when an
 * upload of that load starts or is confirmed: objects older than two hours
 * that no document names are released (document_objects_sweep, the same lock
 * as document_object_release) and removed, at most SWEEP_BATCH. Never throws;
 * returns how many were removed.
 */
export async function sweepUnfiledObjects(organizationId: string, loadId: string): Promise<number> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("document_objects_sweep", { p_org: organizationId, p_load: loadId, p_limit: SWEEP_BATCH });
    if (error) {
      logFailure("sweep", error);
      return 0;
    }
    const names = ((data ?? []) as string[]).filter((p) => isDocumentPathFor(p, organizationId, loadId));
    if (names.length === 0) return 0;
    const removed = await admin.storage.from("load-documents").remove(names);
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

/** upload_link_start (service role): counts one start on the link of `tokenHash`; null when counted, else the database error (link_inactive, link_full, …). */
export async function countLinkStart(tokenHash: string): Promise<DbError | null> {
  const { error } = await createAdminClient().rpc("upload_link_start", { p_token_hash: tokenHash });
  return error ?? null;
}

/** document_add (service role) on behalf of `actorId`: the new document's id, or the database error. */
export async function fileDocument(
  organizationId: string,
  actorId: string,
  doc: { loadId: string; kind: LoadDocumentKind; path: string; name: string; size: number; mime: LoadDocumentMime },
): Promise<{ id: string } | { error: DbError }> {
  const { data, error } = await createAdminClient().rpc("document_add", {
    p_org: organizationId,
    p_actor: actorId,
    p_load_id: doc.loadId,
    p_kind: doc.kind,
    p_file_path: doc.path,
    p_original_name: doc.name,
    p_size_bytes: doc.size,
    p_mime: doc.mime,
  });
  if (error) return { error };
  return { id: data as string };
}

/**
 * Uploads a file the browser already sent to the server (the rate
 * confirmation kept from the reading, Task 8) into the room's load and files
 * it as `kind` on behalf of `userId`. The caller's own guard comes first.
 * The bytes are judged here, as confirmDocumentUpload judges a stored object;
 * a failed filing removes the object. Codes: a file check code, upload_failed,
 * file_failed.
 */
export async function storeOfficeDocument(organizationId: string, userId: string, loadId: string, kind: LoadDocumentKind, file: File): Promise<{ id: string } | { error: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const plan = planFile({ name: file.name, size: bytes.byteLength });
  if (!plan.ok) return { error: plan.code };
  const checked = checkFile({ name: plan.name, size: bytes.byteLength, head: bytes.subarray(0, SNIFF_BYTES) });
  if (!checked.ok) return { error: checked.code };
  const path = documentPath(organizationId, loadId, crypto.randomUUID(), checked.ext);
  const { error } = await createAdminClient().storage.from("load-documents").upload(path, bytes, { contentType: checked.mime, upsert: false });
  if (error) {
    logFailure("server upload", error);
    return { error: "upload_failed" };
  }
  const filed = await fileDocument(organizationId, userId, { loadId, kind, path, name: plan.name, size: bytes.byteLength, mime: checked.mime });
  if ("error" in filed) {
    logFailure("server filing", filed.error);
    await removeUnfiledObject(organizationId, loadId, path);
    return { error: "file_failed" };
  }
  return filed;
}

// ── The driver upload link (Phase 4, task 5): the path without a session ──
// The routes /api/u/<token>/… and the page /u/<token> call these after the
// limiter, with the token's hash only (src/lib/documents/driver-upload.ts).

/** The live link of `tokenHash` with what its page shows (upload_link_resolve), or null for an unknown or unusable one. A database failure throws. */
export async function resolveUploadLink(tokenHash: string): Promise<UploadLinkResolved | null> {
  const { data, error } = await createAdminClient().rpc("upload_link_resolve", { p_token_hash: tokenHash });
  if (error) throw new Error(`upload link lookup failed: ${error.message}`);
  const rows = (data ?? []) as UploadLinkResolved[];
  return rows.length === 1 ? rows[0] : null;
}

/** upload_link_add_document (service role) for the link of `tokenHash`: the new document's id, or the database error. */
export async function fileDriverDocument(
  tokenHash: string,
  doc: { kind: LoadDocumentKind; path: string; name: string; size: number; mime: LoadDocumentMime },
): Promise<{ id: string } | { error: DbError }> {
  const { data, error } = await createAdminClient().rpc("upload_link_add_document", {
    p_token_hash: tokenHash,
    p_kind: doc.kind,
    p_file_path: doc.path,
    p_original_name: doc.name,
    p_size_bytes: doc.size,
    p_mime: doc.mime,
  });
  if (error) return { error };
  return { id: data as string };
}
