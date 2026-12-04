// Database errors of the document and upload link functions (migration 0008,
// section 10) → stable codes, each with a sentence in src/lib/errors/messages.ts.
// The functions raise their code as the message (P0001). Anything else is not
// a document code (the caller logs it and answers save_failed). Pure.

export const DOCUMENT_ERROR_CODES = [
  "not_found",
  "forbidden",
  "stale_record",
  "invalid_input",
  "invalid_choice",
  "conflict",
  "load_cancelled",
  "billing_started",
  "reason_required",
  "review_note_too_long",
  "document_file_missing",
  "file_too_large",
  "link_inactive",
  "link_full",
  // 0031: no document or driver link on an imported load.
  "imported_load_locked",
  // 0048: company files and load comments.
  "confirm_required",
  "category_not_empty",
  "name_taken",
  "comment_locked",
  "load_archived",
] as const;

export type DocumentErrorCode = (typeof DOCUMENT_ERROR_CODES)[number];

const RAISED: ReadonlySet<string> = new Set(DOCUMENT_ERROR_CODES);

/** Unique keys whose violation means "already there": a reused object path, a second live link, a reused token hash. */
const CONFLICT_KEYS = ["load_documents_file_path_key", "room_files_file_path_key", "company_files_file_path_key", "load_upload_links_one_live_key", "load_upload_links_token_hash_key"];

export function documentErrorCode(err: { code?: string; message: string }): DocumentErrorCode | null {
  switch (err.code) {
    case "P0001":
      return RAISED.has(err.message) ? (err.message as DocumentErrorCode) : null;
    case "42501":
      return "forbidden";
    case "23505":
      return CONFLICT_KEYS.some((k) => err.message.includes(`"${k}"`)) ? "conflict" : null;
    default:
      return null;
  }
}
