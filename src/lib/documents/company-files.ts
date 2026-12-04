import "server-only";
import { isCompanyFilePath } from "@/lib/company-files/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CompanyFolderKey, LoadDocumentMime } from "@/types/database";
import { SNIFF_BYTES } from "./file-check";
import { readHead } from "./read-head";

// The service-key side of a company file upload (migration 0048), as
// room-files.ts is for truck, trailer and accident files: no client may write
// the company-files bucket or call company_file_add. Every function takes the
// session's room, runs only after the calling action's own guard
// (src/lib/actions/company-files.ts) and works only on object names of that
// room. The service client never leaves this file (AGENTS.md allows it here).

type DbError = { code?: string; message: string };

const logFailure = (what: string, e: { message?: string } | null | undefined) => console.error(`[company-files] ${what} failed:`, e?.message ?? "unknown");

/** A one-time upload URL for `path`, or null when it cannot be signed. */
export async function signCompanyFileUpload(organizationId: string, path: string): Promise<{ signedUrl: string } | null> {
  if (!isCompanyFilePath(organizationId, path)) return null;
  const { data, error } = await createAdminClient().storage.from("company-files").createSignedUploadUrl(path);
  if (error || !data) {
    logFailure("sign upload", error);
    return null;
  }
  return { signedUrl: data.signedUrl };
}

/** What storage holds at `path`: size, recorded type, first bytes; null when there is no object (or it cannot be read). */
export async function readStoredCompanyFile(organizationId: string, path: string): Promise<{ size: number; contentType: string | null; head: Uint8Array } | null> {
  if (!isCompanyFilePath(organizationId, path)) return null;
  const bucket = createAdminClient().storage.from("company-files");
  const info = await bucket.info(path);
  if (info.error || !info.data) return null;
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
  return { size: Number(info.data.size), contentType, head };
}

/** Removes the object unless a file row names it: the database decides under the object row's lock (company_file_object_release). */
export async function removeUnfiledCompanyFile(organizationId: string, path: string): Promise<boolean> {
  if (!isCompanyFilePath(organizationId, path)) return false;
  const admin = createAdminClient();
  const released = await admin.rpc("company_file_object_release", { p_org: organizationId, p_path: path });
  if (released.error) {
    logFailure("release", released.error);
    return false;
  }
  if (released.data !== true) return false;
  const { error } = await admin.storage.from("company-files").remove([path]);
  if (error) {
    logFailure("remove", error);
    return false;
  }
  return true;
}

/** How many unfiled objects one sweep removes at most. */
export const COMPANY_FILE_SWEEP_BATCH = 20;

/** Removes the room's old objects no file names (an upload never finished). Never throws. */
export async function sweepUnfiledCompanyFiles(organizationId: string): Promise<number> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("company_file_objects_sweep", { p_org: organizationId, p_limit: COMPANY_FILE_SWEEP_BATCH });
    if (error) {
      logFailure("sweep", error);
      return 0;
    }
    const names = ((data ?? []) as string[]).filter((p) => isCompanyFilePath(organizationId, p));
    if (names.length === 0) return 0;
    const removed = await admin.storage.from("company-files").remove(names);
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

/** company_file_add (service role) on behalf of `actorId`: the new file's id, or the database error. The link is set later, by Edit. */
export async function fileCompanyFile(
  organizationId: string,
  actorId: string,
  doc: {
    folder: CompanyFolderKey;
    category: string | null;
    name: string;
    note: string | null;
    documentDate: string | null;
    expiresOn: string | null;
    path: string;
    size: number;
    mime: LoadDocumentMime;
  },
): Promise<{ id: string } | { error: DbError }> {
  if (!isCompanyFilePath(organizationId, doc.path)) return { error: { code: "P0001", message: "invalid_input" } };
  const { data, error } = await createAdminClient().rpc("company_file_add", {
    p_org: organizationId,
    p_actor: actorId,
    p_folder: doc.folder,
    p_category: doc.category,
    p_name: doc.name,
    p_note: doc.note,
    p_document_date: doc.documentDate,
    p_expires_on: doc.expiresOn,
    p_link_type: null,
    p_link_id: null,
    p_file_path: doc.path,
    p_size_bytes: doc.size,
    p_mime: doc.mime,
  });
  if (error) return { error };
  return { id: data as string };
}
