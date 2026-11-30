import { errorMessage } from "@/lib/errors/messages";
import { DOCUMENT_ERROR_CODES, documentErrorCode } from "./db-errors";

describe("documentErrorCode", () => {
  it.each(DOCUMENT_ERROR_CODES.filter((c) => c !== "forbidden"))("passes the raised code %s through", (code) => {
    expect(documentErrorCode({ code: "P0001", message: code })).toBe(code);
  });

  it("maps a privilege refusal to forbidden", () => {
    expect(documentErrorCode({ code: "42501", message: "forbidden" })).toBe("forbidden");
    expect(documentErrorCode({ code: "42501", message: "permission denied for function upload_link_resolve" })).toBe("forbidden");
  });

  it("maps a duplicate path or a second live link to conflict", () => {
    expect(documentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "load_documents_file_path_key"' })).toBe("conflict");
    expect(documentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "room_files_file_path_key"' })).toBe("conflict");
    expect(documentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "load_upload_links_one_live_key"' })).toBe("conflict");
    expect(documentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "load_upload_links_token_hash_key"' })).toBe("conflict");
  });

  it("returns null for anything else", () => {
    expect(documentErrorCode({ code: "P0001", message: "something_else" })).toBeNull();
    expect(documentErrorCode({ code: "23505", message: 'duplicate key value violates unique constraint "other"' })).toBeNull();
    expect(documentErrorCode({ code: "XX000", message: "boom" })).toBeNull();
    expect(documentErrorCode({ message: "link_inactive" })).toBeNull();
  });

  it("has an English sentence for every code", () => {
    for (const code of DOCUMENT_ERROR_CODES) expect(errorMessage(code), code).not.toBe(errorMessage("no_such_code"));
  });
});

describe("the new messages", () => {
  it("answers every dead link with the design's sentence", () => {
    expect(errorMessage("link_inactive")).toBe("This link is no longer active. Ask your dispatcher for a new one.");
  });

  it("follows the text rules: sentence case, no exclamation marks", () => {
    for (const code of ["link_inactive", "link_full", "file_empty", "file_too_large", "file_type_not_allowed", "file_type_mismatch", "document_file_missing", "review_note_too_long"]) {
      const m = errorMessage(code);
      expect(m, code).not.toBe(errorMessage("no_such_code"));
      expect(m, code).not.toContain("!");
      expect(m[0], code).toBe(m[0].toUpperCase());
    }
  });
});
