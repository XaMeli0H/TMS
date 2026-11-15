// The file check of an upload (Phase 4, "Загрузка файла"): the type comes
// from the file's first bytes (PDF, JPEG, PNG, HEIC, TIFF), never from the
// browser's word for it, and must agree with the name's extension; at most
// 25 MB (the bucket's file_size_limit). The stored extension and mime follow
// the sniffed type; document_object_problem (migration 0008) checks the same
// pairing on the path. Pure.
import type { LoadDocumentMime } from "@/types/database";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** How many leading bytes sniffFileType needs (the HEIF brand ends at byte 12). */
export const SNIFF_BYTES = 16;

export type FileType = "pdf" | "jpeg" | "png" | "heic" | "tiff";
export type StoredExtension = "pdf" | "jpg" | "png" | "heic" | "tif";

export const FILE_TYPES: Record<FileType, { mime: LoadDocumentMime; ext: StoredExtension; extensions: readonly string[] }> = {
  pdf: { mime: "application/pdf", ext: "pdf", extensions: ["pdf"] },
  jpeg: { mime: "image/jpeg", ext: "jpg", extensions: ["jpg", "jpeg"] },
  png: { mime: "image/png", ext: "png", extensions: ["png"] },
  heic: { mime: "image/heic", ext: "heic", extensions: ["heic", "heif"] },
  tiff: { mime: "image/tiff", ext: "tif", extensions: ["tif", "tiff"] },
};

export const STORED_EXTENSIONS: readonly StoredExtension[] = Object.values(FILE_TYPES).map((t) => t.ext);

/** The accept attribute of the file inputs. */
export const ACCEPT_ATTRIBUTE = [
  ...Object.values(FILE_TYPES).map((t) => t.mime),
  ...Object.values(FILE_TYPES).flatMap((t) => t.extensions.map((e) => `.${e}`)),
].join(",");

/** HEIF brands of still images (Apple writes heic; mif1/msf1 are the generic HEIF ones). AVIF is not accepted. */
const HEIF_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) => b.length >= at + sig.length && sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** The type the leading bytes show, or null for anything else. */
export function sniffFileType(head: Uint8Array): FileType | null {
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  if (startsWith(head, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (startsWith(head, [0x49, 0x49, 0x2a, 0x00]) || startsWith(head, [0x4d, 0x4d, 0x00, 0x2a])) return "tiff";
  if (head.length >= 12 && ascii(head, 4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(head, 8, 12))) return "heic";
  return null;
}

/** The name's last extension in lower case, or null (none, a dot file, a trailing dot). */
export function fileExtension(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  return name.slice(dot + 1).toLowerCase();
}

export type FileCheckCode = "invalid_input" | "file_empty" | "file_too_large" | "file_type_not_allowed" | "file_type_mismatch";
export type FileCheck = { ok: true; type: FileType; mime: LoadDocumentMime; ext: StoredExtension } | { ok: false; code: FileCheckCode };

/**
 * Judges an uploaded object: its size in bytes (from storage, not the
 * browser), its first bytes (SNIFF_BYTES suffice) and the uploader's file
 * name. In this order: a size that is not a whole number, empty, over 25 MB,
 * a type outside the five, then an extension that does not name the type
 * (no extension included).
 */
export function checkFile(input: { name: string; size: number; head: Uint8Array }): FileCheck {
  if (!Number.isSafeInteger(input.size) || input.size < 0) return { ok: false, code: "invalid_input" };
  if (input.size === 0) return { ok: false, code: "file_empty" };
  if (input.size > MAX_FILE_BYTES) return { ok: false, code: "file_too_large" };
  const type = sniffFileType(input.head);
  if (!type) return { ok: false, code: "file_type_not_allowed" };
  const ext = fileExtension(input.name);
  if (!ext || !FILE_TYPES[type].extensions.includes(ext)) return { ok: false, code: "file_type_mismatch" };
  return { ok: true, type, mime: FILE_TYPES[type].mime, ext: FILE_TYPES[type].ext };
}
