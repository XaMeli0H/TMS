// The two halves of an office upload (Phase 4, "Загрузка файла"). Pure.
//
// planUpload: before the server signs an upload URL, from what the browser
// says about the file (kind, name, size): the kind is one of the five, the
// name 1..255 characters, the size 1 byte .. 25 MB, and the name's extension
// names one of the five types. The stored object then gets that type's
// extension and is uploaded with that type's mime, so storage records it.
//
// judgeStoredObject: after the upload, from what storage holds (its size,
// recorded type and first bytes) and the object name the server chose: the
// file check of file-check.ts on the stored size and bytes, and the bytes'
// type must be the one the path and storage carry. Anything else is refused
// and the object is removed by the caller.
import { isDocumentKind } from "./kinds";
import { checkFile, fileExtension, FILE_TYPES, MAX_FILE_BYTES, type FileCheck, type FileType, type StoredExtension } from "./file-check";
import { parseDocumentPath } from "./paths";
import { companyFileExt } from "@/lib/company-files/paths";
import { parseRoomFilePath } from "./room-file-paths";
import type { LoadDocumentKind, LoadDocumentMime } from "@/types/database";

/** The longest file name a document keeps (load_documents.original_name). */
export const MAX_NAME_LENGTH = 255;

export type UploadPlan =
  | { ok: true; kind: LoadDocumentKind; name: string; size: number; ext: StoredExtension; mime: LoadDocumentMime }
  | { ok: false; field: "kind" | "file"; code: string };

/** The type a file name's extension names, or null. */
export function typeOfName(name: string): FileType | null {
  const ext = fileExtension(name);
  if (!ext) return null;
  for (const [type, t] of Object.entries(FILE_TYPES) as [FileType, (typeof FILE_TYPES)[FileType]][]) if (t.extensions.includes(ext)) return type;
  return null;
}

/**
 * Judges an upload before it starts. `size` is a decimal string or number of
 * bytes as the browser reports it; the stored object's own size is checked again
 * after the upload. Field errors: `kind` (required, invalid_choice) or `file`
 * (required, file_name_too_long, invalid_input, file_empty, file_too_large, file_type_not_allowed).
 */
export function planUpload(input: { kind: unknown; name: unknown; size: unknown }): UploadPlan {
  if (input.kind === null || input.kind === undefined || input.kind === "") return { ok: false, field: "kind", code: "required" };
  if (!isDocumentKind(input.kind)) return { ok: false, field: "kind", code: "invalid_choice" };
  const file = planFile(input);
  return file.ok ? { ...file, kind: input.kind } : file;
}

export type FilePlan = { ok: true; name: string; size: number; ext: StoredExtension; mime: LoadDocumentMime } | { ok: false; field: "file"; code: string };

/**
 * The file half of planUpload, for uploads with their own kind check (room
 * files): name 1..255 characters, size 1 byte .. 25 MB, the name's extension
 * one of the five types. Codes: required, file_name_too_long, invalid_input,
 * file_empty, file_too_large, file_type_not_allowed.
 */
export function planFile(input: { name: unknown; size: unknown }): FilePlan {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name === "") return { ok: false, field: "file", code: "required" };
  if (name.length > MAX_NAME_LENGTH) return { ok: false, field: "file", code: "file_name_too_long" };
  const size = typeof input.size === "number" ? input.size : typeof input.size === "string" && /^\d{1,12}$/.test(input.size) ? Number(input.size) : NaN;
  if (!Number.isSafeInteger(size) || size < 0) return { ok: false, field: "file", code: "invalid_input" };
  if (size === 0) return { ok: false, field: "file", code: "file_empty" };
  if (size > MAX_FILE_BYTES) return { ok: false, field: "file", code: "file_too_large" };
  const type = typeOfName(name);
  if (!type) return { ok: false, field: "file", code: "file_type_not_allowed" };
  return { ok: true, name, size, ext: FILE_TYPES[type].ext, mime: FILE_TYPES[type].mime };
}

/**
 * Judges the stored object: `size` and `contentType` as storage recorded them,
 * `head` its first bytes (SNIFF_BYTES), `name` the uploader's file name, `path`
 * the object name. ok only when checkFile passes and the sniffed type's
 * extension and mime are the path's and storage's (file_type_mismatch otherwise).
 */
export function judgeStoredObject(input: { name: string; path: string; size: number; contentType: string | null; head: Uint8Array }): FileCheck {
  const checked = checkFile({ name: input.name, size: input.size, head: input.head });
  if (!checked.ok) return checked;
  const ext = (parseDocumentPath(input.path) ?? parseRoomFilePath(input.path))?.ext ?? companyFileExt(input.path);
  if (!ext) return { ok: false, code: "invalid_input" };
  const recorded = (input.contentType ?? "").split(";")[0].trim().toLowerCase();
  if (ext !== checked.ext || recorded !== checked.mime) return { ok: false, code: "file_type_mismatch" };
  return checked;
}

/** "18 KB", "1.4 MB": a file size for the documents list (1 KB = 1024 bytes; under 1 KB is "1 KB"). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, "") : Math.round(mb)} MB`;
}
