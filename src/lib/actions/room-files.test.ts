// The room file actions against mocked Supabase and storage: each of the twelve
// guards runs before the form is read; the owner is the session's room's; the
// stored object is judged by its bytes before it is filed, and a refused one is
// removed; success and removal are audited with the owner's id.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const OWNER = "55555555-5555-4555-8555-555555555555";
const FILE_ID = "66666666-6666-4666-8666-666666666666";
const NAME = "77777777-7777-4777-8777-777777777777";
const UPDATED = "2026-11-16T15:00:00.123+00:00";
const PDF_HEAD = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n");
// An iPhone HEIC: ftyp box with the heic brand.
const HEIC_HEAD = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63]);

type Result = { data: unknown; error: { code?: string; message: string } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: null, error: null };
const rpc = vi.fn();
const eqCalls: [string, string, unknown][] = [];
const audit = vi.fn();
const revalidatePath = vi.fn();
const guard = vi.fn();

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "order", "limit", "range"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") eqCalls.push([table, a[0] as string, a[1]]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve((tableResults[table]?.shift() ?? { data: null, error: null }) as Result).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
let assertError: Error | null = null;
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    guard(...a);
    if (assertError) throw assertError;
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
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
const fileRoomFile = vi.fn();
vi.mock("@/lib/documents/room-files", () => ({
  signRoomFileUpload: (...a: unknown[]) => sign(...a),
  readStoredRoomFile: (...a: unknown[]) => readStored(...a),
  removeUnfiledRoomFile: (...a: unknown[]) => removeUnfiled(...a),
  sweepUnfiledRoomFiles: (...a: unknown[]) => sweep(...a),
  fileRoomFile: (...a: unknown[]) => fileRoomFile(...a),
}));

import { ActionError } from "./action-error";
import * as actions from "./room-files";

type Case = { label: string; type: "truck" | "trailer" | "accident" | "company"; module: string; entity: string; table: string | null; page: string; start: typeof actions.startTruckFileUpload; confirm: typeof actions.confirmTruckFileUpload; archive: typeof actions.archiveTruckFile; kind: string; badKind: string };
const CASES: Case[] = [
  { label: "truck", type: "truck", module: "trucks", entity: "truck", table: "trucks", page: "/trucks", start: actions.startTruckFileUpload, confirm: actions.confirmTruckFileUpload, archive: actions.archiveTruckFile, kind: "registration", badKind: "police_report" },
  { label: "trailer", type: "trailer", module: "trailers", entity: "trailer", table: "trailers", page: "/trailers", start: actions.startTrailerFileUpload, confirm: actions.confirmTrailerFileUpload, archive: actions.archiveTrailerFile, kind: "title", badKind: "w9" },
  { label: "accident", type: "accident", module: "safety", entity: "accident", table: "accidents", page: "/safety/accidents", start: actions.startAccidentFileUpload, confirm: actions.confirmAccidentFileUpload, archive: actions.archiveAccidentFile, kind: "police_report", badKind: "registration" },
  { label: "company", type: "company", module: "admin", entity: "organization", table: null, page: "/settings/company", start: actions.startCompanyFileUpload, confirm: actions.confirmCompanyFileUpload, archive: actions.archiveCompanyFile, kind: "w9", badKind: "registration" },
];

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};
const ownerId = (c: Case) => (c.type === "company" ? ROOM : OWNER);
const pathOf = (c: Case, ext = "pdf") => `${ROOM}/${c.type}/${ownerId(c)}/${NAME}.${ext}`;
const ownerField = (c: Case): Record<string, string> => (c.type === "company" ? {} : { owner_id: OWNER });

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: null, error: null };
  assertError = null;
  for (const f of [rpc, audit, revalidatePath, guard, sign, readStored, removeUnfiled, sweep, fileRoomFile]) f.mockReset();
  sweep.mockResolvedValue(0);
  sign.mockResolvedValue({ signedUrl: "http://storage.test/sign?token=t" });
  readStored.mockResolvedValue({ size: 2048, contentType: "application/pdf", head: PDF_HEAD });
  removeUnfiled.mockResolvedValue(true);
  fileRoomFile.mockResolvedValue({ id: FILE_ID });
  eqCalls.length = 0;
});

describe("every action guards first, with its module's edit", () => {
  it.each(CASES)("$label: the guard runs before the form is read, and its refusal is thrown", async (c) => {
    assertError = new ActionError("forbidden");
    const poisoned = { get: () => { throw new Error("form read before the guard"); } } as unknown as FormData;
    await expect(c.start(poisoned)).rejects.toMatchObject({ code: "forbidden" });
    await expect(c.confirm(poisoned)).rejects.toMatchObject({ code: "forbidden" });
    await expect(c.archive({}, poisoned)).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledTimes(3);
    for (const call of guard.mock.calls) expect(call).toEqual([c.module, "edit"]);
  });

  it.each(CASES)("$label: a form from another room is refused before any read", async (c) => {
    const f = { room_id: OTHER_ROOM, ...ownerField(c), kind: c.kind, name: "a.pdf", size: "1", path: pathOf(c), id: FILE_ID, updated_at: UPDATED };
    expect(await c.start(form(f))).toEqual({ error: "room_changed" });
    expect(await c.confirm(form(f))).toEqual({ error: "room_changed" });
    expect(await c.archive({}, form(f))).toEqual({ error: "room_changed" });
    expect(sign).not.toHaveBeenCalled();
    expect(readStored).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe.each(CASES)("$label start", (c) => {
  const start = (extra: Record<string, string> = {}) => c.start(form({ ...ownerField(c), kind: c.kind, name: "scan.PDF", size: "2048", ...extra }));

  it("signs <room>/<type>/<owner>/<uuid>.<ext> for an owner of the session's room", async () => {
    if (c.table) tableResults[c.table] = [{ data: { id: OWNER }, error: null }];
    const res = await start();
    expect(res.error).toBeUndefined();
    expect(res.ticket).toMatchObject({ signedUrl: "http://storage.test/sign?token=t", contentType: "application/pdf" });
    expect(res.ticket!.path).toMatch(new RegExp(`^${ROOM}/${c.type}/${ownerId(c)}/[0-9a-f-]{36}\\.pdf$`));
    expect(sign).toHaveBeenCalledWith(ROOM, { type: c.type, id: ownerId(c) }, res.ticket!.path);
    if (c.table) expect(eqCalls).toContainEqual([c.table, "organization_id", ROOM]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a kind of another owner is invalid_choice; a bad file is a file error; nothing is signed", async () => {
    expect(await start({ kind: c.badKind })).toEqual({ fieldErrors: { kind: "invalid_choice" } });
    expect(await start({ kind: "" })).toEqual({ fieldErrors: { kind: "required" } });
    expect(await start({ name: "notes.docx" })).toEqual({ fieldErrors: { file: "file_type_not_allowed" } });
    expect(await start({ size: "0" })).toEqual({ fieldErrors: { file: "file_empty" } });
    expect(sign).not.toHaveBeenCalled();
  });

  if (c.table) {
    it("an owner not live in the room is not_found; a malformed owner id invalid_input; no sweep", async () => {
      tableResults[c.table!] = [{ data: null, error: null }];
      expect(await start()).toEqual({ error: "not_found" });
      expect(await start({ owner_id: "nope" })).toEqual({ error: "invalid_input" });
      expect(sweep).not.toHaveBeenCalled();
      expect(sign).not.toHaveBeenCalled();
    });
  } else {
    it("ignores a posted owner id: the owner is the session's room", async () => {
      const res = await start({ owner_id: OWNER });
      expect(res.ticket!.path.startsWith(`${ROOM}/company/${ROOM}/`)).toBe(true);
    });
  }

  it("a failed signature is save_failed", async () => {
    if (c.table) tableResults[c.table] = [{ data: { id: OWNER }, error: null }];
    sign.mockResolvedValue(null);
    expect(await start()).toEqual({ error: "save_failed" });
  });
});

describe.each(CASES)("$label confirm", (c) => {
  const confirm = (extra: Record<string, string> = {}) => c.confirm(form({ ...ownerField(c), kind: c.kind, name: "scan.pdf", path: pathOf(c), ...extra }));
  const owner = { type: c.type, id: ownerId(c) };

  it("files the stored object as the session's user, audits with the owner's id and refreshes the page", async () => {
    expect(await confirm()).toEqual({});
    expect(readStored).toHaveBeenCalledWith(ROOM, owner, pathOf(c));
    expect(fileRoomFile).toHaveBeenCalledWith(ROOM, "u1", { owner, kind: c.kind, path: pathOf(c), name: "scan.pdf", size: 2048, mime: "application/pdf" });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: c.entity, entityId: ownerId(c), action: "file_added", payload: { file_id: FILE_ID, kind: c.kind } });
    expect(removeUnfiled).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith(c.page);
  });

  it("refuses a path outside the room, the owner or the type without touching storage", async () => {
    expect(await confirm({ path: `${OTHER_ROOM}/${c.type}/${ownerId(c)}/${NAME}.pdf` })).toEqual({ error: "invalid_input" });
    expect(await confirm({ path: `${ROOM}/${c.type}/${FILE_ID}/${NAME}.pdf` })).toEqual({ error: c.type === "company" ? "invalid_input" : "invalid_input" });
    expect(await confirm({ path: `${ROOM}/${c.type === "truck" ? "trailer" : "truck"}/${ownerId(c)}/${NAME}.pdf` })).toEqual({ error: "invalid_input" });
    expect(readStored).not.toHaveBeenCalled();
    expect(removeUnfiled).not.toHaveBeenCalled();
  });

  it("an object that is not there: document_file_missing", async () => {
    readStored.mockResolvedValue(null);
    expect(await confirm()).toEqual({ error: "document_file_missing" });
    expect(fileRoomFile).not.toHaveBeenCalled();
  });

  it("a HEIC stored as .jpg is file_type_mismatch, the object removed, no row, no audit", async () => {
    readStored.mockResolvedValue({ size: 4096, contentType: "image/jpeg", head: HEIC_HEAD });
    expect(await confirm({ name: "IMG_1.jpg", path: pathOf(c, "jpg") })).toEqual({ fieldErrors: { file: "file_type_mismatch" } });
    expect(removeUnfiled).toHaveBeenCalledWith(ROOM, owner, pathOf(c, "jpg"));
    expect(fileRoomFile).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("the stored size decides: an oversized object is refused and removed", async () => {
    readStored.mockResolvedValue({ size: 25 * 1024 * 1024 + 1, contentType: "application/pdf", head: PDF_HEAD });
    expect(await confirm()).toEqual({ fieldErrors: { file: "file_too_large" } });
    expect(removeUnfiled).toHaveBeenCalled();
  });

  it("a kind of another owner is invalid_choice and the object removed", async () => {
    expect(await confirm({ kind: c.badKind })).toEqual({ fieldErrors: { kind: "invalid_choice" } });
    expect(removeUnfiled).toHaveBeenCalledWith(ROOM, owner, pathOf(c));
    expect(fileRoomFile).not.toHaveBeenCalled();
  });

  it("room_file_add answering not_found (archived owner) is not_found and the object removed", async () => {
    fileRoomFile.mockResolvedValue({ error: { code: "P0001", message: "not_found" } });
    expect(await confirm()).toEqual({ error: "not_found" });
    expect(removeUnfiled).toHaveBeenCalledTimes(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a conflict keeps the object (a file row names it); anything unknown is save_failed and removes it", async () => {
    fileRoomFile.mockResolvedValue({ error: { code: "23505", message: 'duplicate key value violates unique constraint "room_files_file_path_key"' } });
    expect(await confirm()).toEqual({ error: "conflict" });
    expect(removeUnfiled).not.toHaveBeenCalled();
    fileRoomFile.mockResolvedValue({ error: { code: "XX000", message: "boom" } });
    expect(await confirm()).toEqual({ error: "save_failed" });
    expect(removeUnfiled).toHaveBeenCalledTimes(1);
  });

  it("an audit failure after filing is audit_failed (the file stands) and the page is refreshed, so a retry does not file it twice", async () => {
    audit.mockRejectedValue(new Error("no"));
    expect(await confirm()).toEqual({ error: "audit_failed" });
    expect(removeUnfiled).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith(c.page);
  });
});

describe.each(CASES)("$label archive", (c) => {
  const live = { owner_type: c.type, kind: c.kind, truck_id: c.type === "truck" ? OWNER : null, trailer_id: c.type === "trailer" ? OWNER : null, accident_id: c.type === "accident" ? OWNER : null };
  const archive = (extra: Record<string, string> = {}) => c.archive({}, form({ id: FILE_ID, updated_at: UPDATED, ...extra }));

  it("archives a live file of the room's owner type, audits file_removed with the owner's id and refreshes the page", async () => {
    tableResults.room_file_list = [{ data: live, error: null }];
    expect(await archive()).toEqual({});
    expect(rpc).toHaveBeenCalledWith("room_file_archive", { p_org: ROOM, p_file_id: FILE_ID, p_expected_updated_at: UPDATED });
    expect(eqCalls).toContainEqual(["room_file_list", "organization_id", ROOM]);
    expect(eqCalls).toContainEqual(["room_file_list", "owner_type", c.type]);
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: c.entity, entityId: ownerId(c), action: "file_removed", payload: { file_id: FILE_ID, kind: c.kind } });
    expect(revalidatePath).toHaveBeenCalledWith(c.page);
  });

  it("a file not live in the room (or of another owner type) is not_found; malformed fields invalid_input", async () => {
    tableResults.room_file_list = [{ data: null, error: null }];
    expect(await archive()).toMatchObject({ error: "not_found" });
    expect(await archive({ id: "nope" })).toMatchObject({ error: "invalid_input" });
    expect(await archive({ updated_at: "yesterday" })).toMatchObject({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a stale form is stale_record and nothing is audited", async () => {
    tableResults.room_file_list = [{ data: live, error: null }];
    rpcResult = { data: null, error: { code: "P0001", message: "stale_record" } };
    expect(await archive()).toMatchObject({ error: "stale_record" });
    expect(audit).not.toHaveBeenCalled();
  });

  it("an audit failure after removing is audit_failed (the file is gone) and the page is refreshed, so Remove is not offered again", async () => {
    tableResults.room_file_list = [{ data: live, error: null }];
    audit.mockRejectedValue(new Error("no"));
    expect(await archive()).toMatchObject({ error: "audit_failed" });
    expect(rpc).toHaveBeenCalledWith("room_file_archive", { p_org: ROOM, p_file_id: FILE_ID, p_expected_updated_at: UPDATED });
    expect(revalidatePath).toHaveBeenCalledWith(c.page);
  });
});
