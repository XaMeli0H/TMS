// The document actions against mocked Supabase and storage: the room is the
// session's; an upload is signed only for a load of the room and only after
// the name and size pass; the stored object is judged by its bytes before it
// is filed (as the session's user), and a refused one is removed; reviews need
// accounting edit; every change is audited.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const LOAD = "55555555-5555-4555-8555-555555555555";
const DOC = "66666666-6666-4666-8666-666666666666";
const FILE = "77777777-7777-4777-8777-777777777777";
const UPDATED = "2026-11-16T15:00:00.123+00:00";
const PATH = `${ROOM}/${LOAD}/${FILE}.pdf`;
const PDF_HEAD = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n");
const JPEG_HEAD = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);

type Result = { data: unknown; error: { code?: string; message: string } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: null, error: null };
const rpc = vi.fn();
const eqCalls: [string, string, unknown][] = [];
const audit = vi.fn();
const revalidatePath = vi.fn();

function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "order", "limit", "range"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") eqCalls.push([table, a[0] as string, a[1]]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
let assertError: Error | null = null;
let accountingEdit = true;
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => {
    if (assertError) throw assertError;
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["loads", "accounting"] }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, module: string) => module !== "accounting" || accountingEdit }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

const sign = vi.fn();
const readStored = vi.fn();
const removeUnfiled = vi.fn();
const sweep = vi.fn();
const fileDoc = vi.fn();
vi.mock("@/lib/documents/storage", () => ({
  signDocumentUpload: (...a: unknown[]) => sign(...a),
  readStoredObject: (...a: unknown[]) => readStored(...a),
  removeUnfiledObject: (...a: unknown[]) => removeUnfiled(...a),
  sweepUnfiledObjects: (...a: unknown[]) => sweep(...a),
  fileDocument: (...a: unknown[]) => fileDoc(...a),
}));

import { ActionError } from "./action-error";
import { archiveDocument, confirmDocumentUpload, reviewDocument, setDocumentExpiry, startDocumentUpload } from "./documents";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, returnTo: `/loads?id=${LOAD}`, ...fields })) f.set(k, v);
  return f;
};

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: null, error: null };
  assertError = null;
  accountingEdit = true;
  for (const f of [rpc, audit, revalidatePath, sign, readStored, removeUnfiled, sweep, fileDoc]) f.mockReset();
  sweep.mockResolvedValue(0);
  sign.mockResolvedValue({ signedUrl: "http://storage.test/sign?token=t" });
  readStored.mockResolvedValue({ size: 2048, contentType: "application/pdf", head: PDF_HEAD });
  removeUnfiled.mockResolvedValue(true);
  fileDoc.mockResolvedValue({ id: DOC });
  eqCalls.length = 0;
});

describe("startDocumentUpload", () => {
  const start = (extra: Record<string, string> = {}) => startDocumentUpload(form({ load_id: LOAD, kind: "pod", name: "pod.PDF", size: "2048", ...extra }));

  it("signs a new object <room>/<load>/<uuid>.<ext> of a load of the session's room, with the name's type", async () => {
    tableResults.load_list = [{ data: { id: LOAD }, error: null }];
    const res = await start();
    expect(res.error).toBeUndefined();
    expect(res.ticket).toMatchObject({ signedUrl: "http://storage.test/sign?token=t", contentType: "application/pdf" });
    expect(res.ticket!.path).toMatch(new RegExp(`^${ROOM}/${LOAD}/[0-9a-f-]{36}\\.pdf$`));
    expect(sign).toHaveBeenCalledWith(ROOM, LOAD, res.ticket!.path);
    expect(eqCalls).toContainEqual(["load_list", "organization_id", ROOM]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("sweeps the load's folder of unfiled objects (ruling 1), only for a load of the room", async () => {
    tableResults.load_list = [{ data: { id: LOAD }, error: null }];
    await start();
    expect(sweep).toHaveBeenCalledWith(ROOM, LOAD);
    sweep.mockReset();
    tableResults.load_list = [{ data: null, error: null }];
    await start();
    expect(sweep).not.toHaveBeenCalled();
  });

  it("refuses a form from another room before reading anything", async () => {
    expect(await startDocumentUpload(form({ room_id: OTHER_ROOM, load_id: LOAD, kind: "pod", name: "a.pdf", size: "1" }))).toEqual({ error: "room_changed" });
    expect(sign).not.toHaveBeenCalled();
  });

  it("answers field errors for the kind and the file before signing", async () => {
    expect(await start({ kind: "" })).toEqual({ fieldErrors: { kind: "required" } });
    expect(await start({ name: "notes.docx" })).toEqual({ fieldErrors: { file: "file_type_not_allowed" } });
    expect(await start({ size: String(25 * 1024 * 1024 + 1) })).toEqual({ fieldErrors: { file: "file_too_large" } });
    expect(await start({ size: "0" })).toEqual({ fieldErrors: { file: "file_empty" } });
    expect(sign).not.toHaveBeenCalled();
  });

  it("a load not in the room is not_found; a malformed load id invalid_input; a failed signature save_failed", async () => {
    tableResults.load_list = [{ data: null, error: null }];
    expect(await start()).toEqual({ error: "not_found" });
    expect(await start({ load_id: "nope" })).toEqual({ error: "invalid_input" });
    tableResults.load_list = [{ data: { id: LOAD }, error: null }];
    sign.mockResolvedValue(null);
    expect(await start()).toEqual({ error: "save_failed" });
  });

  it("the guard's refusal is thrown (useFormAction turns it into the form's error)", async () => {
    assertError = new ActionError("forbidden");
    await expect(start()).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("confirmDocumentUpload", () => {
  const confirm = (extra: Record<string, string> = {}) => confirmDocumentUpload(form({ load_id: LOAD, kind: "pod", name: "pod.pdf", path: PATH, ...extra }));

  it("files a stored PDF as the session's user with the stored size and sniffed type, audits and refreshes", async () => {
    expect(await confirm()).toEqual({});
    expect(readStored).toHaveBeenCalledWith(ROOM, LOAD, PATH);
    expect(fileDoc).toHaveBeenCalledWith(ROOM, "u1", { loadId: LOAD, kind: "pod", path: PATH, name: "pod.pdf", size: 2048, mime: "application/pdf" });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load_document", entityId: DOC, action: "create", payload: { load_id: LOAD, kind: "pod", source: "office" } });
    expect(removeUnfiled).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/loads");
    expect(revalidatePath).toHaveBeenCalledWith("/loads/documents");
    expect(sweep).toHaveBeenCalledWith(ROOM, LOAD);
  });

  it("refuses a path outside the session's room or the load without touching storage", async () => {
    expect(await confirm({ path: `${OTHER_ROOM}/${LOAD}/${FILE}.pdf` })).toEqual({ error: "invalid_input" });
    expect(await confirm({ path: `${ROOM}/${DOC}/${FILE}.pdf` })).toEqual({ error: "invalid_input" });
    expect(await confirm({ path: `${ROOM}/${LOAD}/../x.pdf` })).toEqual({ error: "invalid_input" });
    expect(readStored).not.toHaveBeenCalled();
    expect(removeUnfiled).not.toHaveBeenCalled();
    expect(sweep).not.toHaveBeenCalled();
  });

  it("an object that is not there: document_file_missing", async () => {
    readStored.mockResolvedValue(null);
    expect(await confirm()).toEqual({ error: "document_file_missing" });
    expect(fileDoc).not.toHaveBeenCalled();
  });

  it("JPEG bytes under a PDF name and path are refused and the object removed", async () => {
    readStored.mockResolvedValue({ size: 2048, contentType: "application/pdf", head: JPEG_HEAD });
    expect(await confirm()).toEqual({ fieldErrors: { file: "file_type_mismatch" } });
    expect(removeUnfiled).toHaveBeenCalledWith(ROOM, LOAD, PATH);
    expect(fileDoc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("the stored size decides: an oversized object is refused and removed", async () => {
    readStored.mockResolvedValue({ size: 25 * 1024 * 1024 + 1, contentType: "application/pdf", head: PDF_HEAD });
    expect(await confirm()).toEqual({ fieldErrors: { file: "file_too_large" } });
    expect(removeUnfiled).toHaveBeenCalled();
  });

  it("a bad kind is refused and the object removed", async () => {
    expect(await confirm({ kind: "invoice" })).toEqual({ fieldErrors: { kind: "invalid_choice" } });
    expect(removeUnfiled).toHaveBeenCalled();
  });

  it("a database refusal removes the unfiled object, except a conflict (the path is a document's)", async () => {
    fileDoc.mockResolvedValue({ error: { code: "42501", message: "forbidden" } });
    expect(await confirm()).toEqual({ error: "forbidden" });
    expect(removeUnfiled).toHaveBeenCalledTimes(1);
    fileDoc.mockResolvedValue({ error: { code: "P0001", message: "conflict" } });
    expect(await confirm()).toEqual({ error: "conflict" });
    expect(removeUnfiled).toHaveBeenCalledTimes(1);
    fileDoc.mockResolvedValue({ error: { code: "XX000", message: "boom" } });
    expect(await confirm()).toEqual({ error: "save_failed" });
    expect(removeUnfiled).toHaveBeenCalledTimes(2);
  });

  it("a failed audit leaves the document filed and says so", async () => {
    audit.mockRejectedValue(new ActionError("audit_failed"));
    expect(await confirm()).toEqual({ error: "audit_failed" });
    expect(removeUnfiled).not.toHaveBeenCalled();
  });
});

describe("reviewDocument", () => {
  const review = (extra: Record<string, string> = {}) => reviewDocument({}, form({ id: DOC, updated_at: UPDATED, decision: "accepted", ...extra }));
  const live = () => (tableResults.load_document_list = [{ data: { load_id: LOAD, kind: "pod" }, error: null }]);

  it("accepts in the session's room and audits from and to", async () => {
    live();
    rpcResult = { data: "pending", error: null };
    expect(await review()).toEqual({});
    expect(rpc).toHaveBeenCalledWith("document_review", { p_org: ROOM, p_document_id: DOC, p_expected_updated_at: UPDATED, p_decision: "accepted", p_note: null });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load_document", entityId: DOC, action: "accept", payload: { load_id: LOAD, kind: "pod", from: "pending", to: "accepted", note: null } });
    expect(eqCalls).toContainEqual(["load_document_list", "organization_id", ROOM]);
    // The Unconfirmed uploads queue is refreshed with the card (Phase 4, task 6).
    expect(revalidatePath).toHaveBeenCalledWith("/loads/documents");
  });

  it("rejects with a trimmed reason", async () => {
    live();
    rpcResult = { data: "pending", error: null };
    expect(await review({ decision: "rejected", note: "  Unsigned  " })).toEqual({});
    expect(rpc).toHaveBeenCalledWith("document_review", expect.objectContaining({ p_decision: "rejected", p_note: "Unsigned" }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "reject", payload: expect.objectContaining({ note: "Unsigned" }) }));
  });

  it("a rejection needs a reason of at most 500 characters (field errors on note, nothing called)", async () => {
    expect(await review({ decision: "rejected", note: "  " })).toMatchObject({ fieldErrors: { note: "reason_required" } });
    expect(await review({ decision: "rejected", note: "x".repeat(501) })).toMatchObject({ fieldErrors: { note: "review_note_too_long" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("without accounting edit it throws forbidden", async () => {
    accountingEdit = false;
    await expect(review()).rejects.toMatchObject({ code: "forbidden" });
  });

  it("maps the database's codes: billing_started, stale_record; a document not in the room is not_found", async () => {
    live();
    rpcResult = { data: null, error: { code: "P0001", message: "billing_started" } };
    expect(await review()).toMatchObject({ error: "billing_started" });
    live();
    rpcResult = { data: null, error: { code: "P0001", message: "stale_record" } };
    expect(await review()).toMatchObject({ error: "stale_record" });
    tableResults.load_document_list = [{ data: null, error: null }];
    expect(await review()).toMatchObject({ error: "not_found" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses a malformed decision, id or version", async () => {
    expect(await review({ decision: "maybe" })).toMatchObject({ error: "invalid_input" });
    expect(await review({ id: "x" })).toMatchObject({ error: "invalid_input" });
    expect(await review({ updated_at: "yesterday" })).toMatchObject({ error: "invalid_input" });
    expect(await reviewDocument({}, form({ room_id: OTHER_ROOM, id: DOC, updated_at: UPDATED, decision: "accepted" }))).toEqual({ error: "room_changed" });
  });
});

describe("archiveDocument", () => {
  it("archives in the session's room and audits", async () => {
    tableResults.load_document_list = [{ data: { load_id: LOAD, kind: "bol" }, error: null }];
    expect(await archiveDocument({}, form({ id: DOC, updated_at: UPDATED }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("document_archive", { p_org: ROOM, p_document_id: DOC, p_expected_updated_at: UPDATED });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load_document", entityId: DOC, action: "archive", payload: { load_id: LOAD, kind: "bol" } });
  });

  it("maps billing_started and does not audit", async () => {
    tableResults.load_document_list = [{ data: { load_id: LOAD, kind: "pod" }, error: null }];
    rpcResult = { data: null, error: { code: "P0001", message: "billing_started" } };
    expect(await archiveDocument({}, form({ id: DOC, updated_at: UPDATED }))).toMatchObject({ error: "billing_started" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("permit expiry (0049)", () => {
  const confirm = (extra: Record<string, string> = {}) => confirmDocumentUpload(form({ load_id: LOAD, kind: "permit", name: "permit.pdf", path: PATH, ...extra }));

  it("an uploaded permit with a date: filed, its expiry set and named in the audit", async () => {
    expect(await confirm({ expires_on: "2027-03-31" })).toEqual({});
    expect(rpc).toHaveBeenCalledWith("load_document_set_expiry", { p_org: ROOM, p_document_id: DOC, p_expires_on: "2027-03-31" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: "load_document", action: "create", payload: { load_id: LOAD, kind: "permit", source: "office", expires_on: "2027-03-31" } }));
  });

  it("a permit filed but its date refused: permit_expiry_not_saved, not a failed upload (no second upload)", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "boom" } };
    expect(await confirm({ expires_on: "2027-03-31" })).toEqual({ error: "permit_expiry_not_saved" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "create", payload: { load_id: LOAD, kind: "permit", source: "office" } }));
    expect(removeUnfiled).not.toHaveBeenCalled();
  });

  it("no date, or a date on another kind: no expiry call", async () => {
    expect(await confirm()).toEqual({});
    expect(await confirmDocumentUpload(form({ load_id: LOAD, kind: "pod", name: "pod.pdf", path: PATH, expires_on: "2027-03-31" }))).toEqual({});
    expect(rpc).not.toHaveBeenCalledWith("load_document_set_expiry", expect.anything());
  });

  it("a malformed date is a field error before anything is signed", async () => {
    expect(await startDocumentUpload(form({ load_id: LOAD, kind: "permit", name: "p.pdf", size: "10", expires_on: "03/31/2027" }))).toEqual({ fieldErrors: { expires_on: "invalid_date" } });
    expect(sign).not.toHaveBeenCalled();
  });

  it("setDocumentExpiry: sets or clears a live permit's date and audits the load", async () => {
    tableResults.load_document_list = [{ data: { load_id: LOAD, kind: "permit" }, error: null }, { data: { load_id: LOAD, kind: "permit" }, error: null }];
    expect(await setDocumentExpiry({}, form({ id: DOC, expires_on: "2027-01-15" }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("load_document_set_expiry", { p_org: ROOM, p_document_id: DOC, p_expires_on: "2027-01-15" });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: "load", entityId: LOAD, action: "update", payload: { document_id: DOC, permit_expires_on: "2027-01-15" } });
    expect(eqCalls).toContainEqual(["load_document_list", "organization_id", ROOM]);
    expect(await setDocumentExpiry({}, form({ id: DOC, expires_on: "" }))).toEqual({});
    expect(rpc).toHaveBeenLastCalledWith("load_document_set_expiry", { p_org: ROOM, p_document_id: DOC, p_expires_on: null });
  });

  it("setDocumentExpiry refuses a bad date, a missing document and another kind without calling the database", async () => {
    expect(await setDocumentExpiry({}, form({ id: DOC, expires_on: "2027-02-30" }))).toMatchObject({ fieldErrors: { expires_on: "invalid_date" } });
    tableResults.load_document_list = [{ data: null, error: null }, { data: { load_id: LOAD, kind: "pod" }, error: null }];
    expect(await setDocumentExpiry({}, form({ id: DOC, expires_on: "2027-01-15" }))).toMatchObject({ error: "not_found" });
    expect(await setDocumentExpiry({}, form({ id: DOC, expires_on: "2027-01-15" }))).toMatchObject({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("setDocumentExpiry: the guard runs first; another room's form is refused", async () => {
    assertError = new ActionError("forbidden");
    await expect(setDocumentExpiry({}, form({ id: DOC, expires_on: "" }))).rejects.toThrow(ActionError);
    assertError = null;
    expect(await setDocumentExpiry({}, form({ room_id: OTHER_ROOM, id: DOC, expires_on: "" }))).toEqual({ error: "room_changed" });
  });
});
