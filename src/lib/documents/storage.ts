import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { LoadDocumentKind, LoadDocumentMime, UploadLinkResolved } from "@/types/database";
import { SNIFF_BYTES } from "./file-check";
import { isDocumentPathFor } from "./paths";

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
  // The first bytes only: a ranged read through a short-lived signed URL, and the body is cut after SNIFF_BYTES
  // even if storage ignores the range.
  const signed = await bucket.createSignedUrl(path, 60);
  if (signed.error || !signed.data) {
    logFailure("sign read", signed.error);
    return null;
  }
  try {
    const res = await fetch(signed.data.signedUrl, { headers: { range: `bytes=0-${SNIFF_BYTES - 1}` }, cache: "no-store" });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const head = new Uint8Array(SNIFF_BYTES);
    let got = 0;
    while (got < SNIFF_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.length, SNIFF_BYTES - got);
      head.set(value.subarray(0, take), got);
      got += take;
    }
    await reader.cancel().catch(() => undefined);
    return { size, contentType, head: head.slice(0, got) };
  } catch (e) {
    logFailure("read head", e instanceof Error ? e : null);
    return null;
  }
}

/**
 * Removes the object at `path` unless a document of the room names it: an
 * upload that was refused or never filed. Returns whether it is gone. A path
 * outside the room's load, or a failed read of the documents, removes nothing.
 */
export async function removeUnfiledObject(organizationId: string, loadId: string, path: string): Promise<boolean> {
  if (!isDocumentPathFor(path, organizationId, loadId)) return false;
  const admin = createAdminClient();
  const filed = await admin.from("load_documents").select("id").eq("organization_id", organizationId).eq("file_path", path).limit(1);
  if (filed.error) {
    logFailure("filed check", filed.error);
    return false;
  }
  if ((filed.data ?? []).length > 0) return false;
  const { error } = await admin.storage.from("load-documents").remove([path]);
  if (error) {
    logFailure("remove", error);
    return false;
  }
  return true;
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
