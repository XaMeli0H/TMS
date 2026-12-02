import { beforeEach, describe, expect, it, vi } from "vitest";

// storeOfficeDocument (Task 8): the server-side upload of a file the browser
// already sent (the rate confirmation kept from the reading).
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";

const upload = vi.fn();
const remove = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ upload: (...a: unknown[]) => upload(...a), remove: (...a: unknown[]) => remove(...a) }) },
    rpc: (...a: unknown[]) => rpc(...a),
  }),
}));

import { storeOfficeDocument } from "./storage";

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];
const file = (bytes: number[], name = "rc-1234.pdf") => new File([new Uint8Array(bytes)], name, { type: "application/pdf" });

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ data: {}, error: null });
  remove.mockReset().mockResolvedValue({ error: null });
  rpc.mockReset().mockImplementation(async (name: string) => (name === "document_add" ? { data: "doc-1", error: null } : { data: true, error: null }));
});

describe("storeOfficeDocument", () => {
  it("uploads into the room's load and files the document", async () => {
    await expect(storeOfficeDocument(ROOM, "u1", LOAD, "rate_confirmation", file(PDF))).resolves.toEqual({ id: "doc-1" });
    const [path, , opts] = upload.mock.calls[0];
    expect(path).toMatch(new RegExp(`^${ROOM}/${LOAD}/[0-9a-f-]{36}\\.pdf$`));
    expect(opts).toMatchObject({ contentType: "application/pdf", upsert: false });
    expect(rpc).toHaveBeenCalledWith("document_add", expect.objectContaining({ p_org: ROOM, p_actor: "u1", p_load_id: LOAD, p_kind: "rate_confirmation", p_file_path: path, p_original_name: "rc-1234.pdf", p_size_bytes: PDF.length, p_mime: "application/pdf" }));
  });

  it("refuses a file whose bytes are not an allowed type, before any upload", async () => {
    await expect(storeOfficeDocument(ROOM, "u1", LOAD, "rate_confirmation", file([1, 2, 3, 4, 5]))).resolves.toEqual({ error: "file_type_not_allowed" });
    expect(upload).not.toHaveBeenCalled();
  });

  it("removes the object when filing fails", async () => {
    rpc.mockImplementation(async (name: string) => (name === "document_add" ? { data: null, error: { code: "P0001", message: "x" } } : { data: true, error: null }));
    await expect(storeOfficeDocument(ROOM, "u1", LOAD, "rate_confirmation", file(PDF))).resolves.toEqual({ error: "file_failed" });
    expect(rpc).toHaveBeenCalledWith("document_object_release", expect.objectContaining({ p_org: ROOM, p_load: LOAD }));
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("says so when the upload fails", async () => {
    upload.mockResolvedValue({ data: null, error: { message: "down" } });
    await expect(storeOfficeDocument(ROOM, "u1", LOAD, "rate_confirmation", file(PDF))).resolves.toEqual({ error: "upload_failed" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
