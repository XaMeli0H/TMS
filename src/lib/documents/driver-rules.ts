// The driver upload link's public side (Phase 4, task 5): what the routes
// /api/u/<token>/start and /api/u/<token>/confirm accept, and what they may
// answer. Everything here treats its input as hostile: the routes run without
// a session, for anyone holding (or guessing) a link. Pure: the page's client
// component imports the codes and the kinds.
//
// Answers are stable codes, never raw text; the page maps each to a sentence
// (src/lib/errors/messages.ts). An unknown, expired, revoked, full or closed
// link is one code, link_inactive, with one status, so an answer never tells
// which of these a token is, and nothing about the load beyond the page.
import { isDriverDocumentKind, type DRIVER_DOCUMENT_KINDS } from "./kinds";
import { STORED_EXTENSIONS, type StoredExtension } from "./file-check";
import { planUpload } from "./upload-plan";
import type { LoadDocumentMime } from "@/types/database";

export type DriverKind = (typeof DRIVER_DOCUMENT_KINDS)[number];

/**
 * Requests per window, counted per link and per IP before the token is looked
 * up (upload_link_attempt_reserve, migration 0008b). One file is two requests
 * (start and confirm); a link takes 30 files, so 120 per link leaves room for
 * the page itself, retries and a second phone. 300 per IP: a truck stop's
 * Wi-Fi or a carrier's office can put several drivers behind one address.
 */
export const DRIVER_LIMIT = { windowMs: 15 * 60 * 1000, perLink: 120, perIp: 300 } as const;

/** The largest request body a route reads (a kind, a file name of up to 255 characters, a size or a file reference). */
export const MAX_DRIVER_BODY_BYTES = 2048;

/** Every code a driver route or the page may answer with. */
export const DRIVER_CODES = [
  "link_inactive",
  "upload_rate_limited",
  "upload_unavailable",
  "document_kind_required",
  "invalid_input",
  "file_name_too_long",
  "file_empty",
  "file_too_large",
  "file_type_not_allowed",
  "file_type_mismatch",
  "document_file_missing",
  "upload_failed",
] as const;
export type DriverCode = (typeof DRIVER_CODES)[number];

export function isDriverCode(v: unknown): v is DriverCode {
  return typeof v === "string" && (DRIVER_CODES as readonly string[]).includes(v);
}

/** The HTTP status of each answer: one status for every dead link. */
export function driverStatus(code: DriverCode): number {
  switch (code) {
    case "link_inactive":
      return 404;
    case "upload_rate_limited":
      return 429;
    case "upload_unavailable":
      return 503;
    case "document_file_missing":
    case "upload_failed":
      return 409;
    default:
      return 422;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A file code of planUpload or checkFile as the driver hears it (`required` for the file: invalid_input; anything unexpected too). */
export function driverFileCode(code: string): DriverCode {
  if (code === "file_type_mismatch") return code;
  return code === "file_name_too_long" || code === "file_empty" || code === "file_too_large" || code === "file_type_not_allowed" ? code : "invalid_input";
}

export type DriverStart =
  | { ok: true; kind: DriverKind; name: string; size: number; ext: StoredExtension; mime: LoadDocumentMime }
  | { ok: false; code: DriverCode };

/**
 * The start request's body: `{ kind, name, size }`. kind is one of the four the
 * driver may pick; name and size go through the office's planUpload (1..255
 * characters, 1 byte .. 25 MB, a PDF, JPEG, PNG, HEIC or TIFF name).
 */
export function parseDriverStart(body: unknown): DriverStart {
  if (!isRecord(body)) return { ok: false, code: "invalid_input" };
  if (!isDriverDocumentKind(body.kind)) return { ok: false, code: "document_kind_required" };
  const plan = planUpload({ kind: body.kind, name: body.name, size: body.size });
  if (!plan.ok) return { ok: false, code: plan.field === "kind" ? "document_kind_required" : driverFileCode(plan.code) };
  return { ok: true, kind: body.kind, name: plan.name, size: plan.size, ext: plan.ext, mime: plan.mime };
}

const FILE_REF_RE = new RegExp(`^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.(${STORED_EXTENSIONS.join("|")})$`);

/** The object a start answer names for the browser: `<uuid>.<ext>`. The room and load are never part of it; the server adds them from the link. */
export function driverFileRef(fileId: string, ext: StoredExtension): string {
  const ref = `${fileId}.${ext}`;
  if (!FILE_REF_RE.test(ref)) throw new Error("driverFileRef: not a lowercase uuid and a stored extension");
  return ref;
}

export function parseDriverFileRef(v: unknown): { fileId: string; ext: StoredExtension } | null {
  if (typeof v !== "string") return null;
  const m = FILE_REF_RE.exec(v);
  return m ? { fileId: m[1], ext: m[2] as StoredExtension } : null;
}

export type DriverConfirm = { ok: true; kind: DriverKind; name: string; fileId: string; ext: StoredExtension } | { ok: false; code: DriverCode };

/** The confirm request's body: `{ kind, name, file }` with `file` the reference the start answer gave. The size is the stored object's, read on the server. */
export function parseDriverConfirm(body: unknown): DriverConfirm {
  if (!isRecord(body)) return { ok: false, code: "invalid_input" };
  if (!isDriverDocumentKind(body.kind)) return { ok: false, code: "document_kind_required" };
  const ref = parseDriverFileRef(body.file);
  if (!ref) return { ok: false, code: "invalid_input" };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name === "") return { ok: false, code: "invalid_input" };
  if (name.length > 255) return { ok: false, code: "file_name_too_long" };
  return { ok: true, kind: body.kind, name, fileId: ref.fileId, ext: ref.ext };
}

/**
 * A refusal of upload_link_add_document (its stable code, or null for an
 * unexpected failure) as the driver hears it. A full link is a dead link
 * (one sentence for every case); a stored object that does not match what the
 * server read is a failed upload.
 */
export function driverCodeForDb(code: string | null): DriverCode {
  switch (code) {
    case "link_inactive":
    case "link_full":
      return "link_inactive";
    case "file_too_large":
    case "document_file_missing":
      return code;
    case "invalid_choice":
      return "document_kind_required";
    case "invalid_input":
    case "conflict":
      return "upload_failed";
    default:
      return "upload_unavailable";
  }
}
