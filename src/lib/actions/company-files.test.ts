// The company file actions against mocked Supabase and storage: the module's
// guard runs before the form is read, a folder of the other module is refused
// even when posted to the right guard, the stored object is judged before it
// is filed, and success is audited under the folder's own entity.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const FILE_ID = "66666666-6666-4666-8666-666666666666";
const CAT = "77777777-7777-4777-8777-777777777777";
const PATH = `${ROOM}/88888888-8888-4888-8888-888888888888.pdf`;
const UPDATED = "2026-12-01T15:00:00.123+00:00";
const PDF_HEAD = new TextEncoder().encode("%PDF-1.7\n");

type Result = { data: unknown; error: { code?: string; message: string } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: null, error: null };
const rpc = vi.fn();
const eqCalls: [string, string, unknown][] = [];
const inCalls: [string, string, unknown][] = [];
const audit = vi.fn();
const revalidatePath = vi.fn();
const guard = vi.fn();
let assertError: Error | null = null;

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "is", "or", "ilike", "maybeSingle", "order", "limit"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") eqCalls.push([table, a[0] as string, a[1]]);
      if (m === "in") inCalls.push([table, a[0] as string, a[1]]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve((tableResults[table]?.shift() ?? { data: null, error: null }) as Result).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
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
const fileIt = vi.fn();
vi.mock("@/lib/documents/company-files", () => ({
  signCompanyFileUpload: (...a: unknown[]) => sign(...a),
  readStoredCompanyFile: (...a: unknown[]) => readStored(...a),
  removeUnfiledCompanyFile: (...a: unknown[]) => removeUnfiled(...a),
  sweepUnfiledCompanyFiles: (...a: unknown[]) => sweep(...a),
  fileCompanyFile: (...a: unknown[]) => fileIt(...a),
}));

import { ActionError } from "./action-error";
import * as a from "./company-files";

const GROUPS = [
  {
    module: "safety", entity: "company_file_safety", folderEntity: "company_folder_safety", folder: "ifta", sibling: "accidents", foreign: "factoring",
    start: a.startSafetyUpload, confirm: a.confirmSafetyUpload, update: a.updateSafetyFile, move: a.moveSafetyFile, archive: a.archiveSafetyFile,
    saveCategory: a.saveSafetyCategory, archiveCategory: a.archiveSafetyCategory, moveFolder: a.moveSafetyFolder, moveCategory: a.moveSafetyCategory,
  },
  {
    module: "accounting", entity: "company_file_accounting", folderEntity: "company_folder_accounting", folder: "factoring", sibling: "accounting", foreign: "ifta",
    start: a.startAccountingUpload, confirm: a.confirmAccountingUpload, update: a.updateAccountingFile, move: a.moveAccountingFile, archive: a.archiveAccountingFile,
    saveCategory: a.saveAccountingCategory, archiveCategory: a.archiveAccountingCategory, moveFolder: a.moveAccountingFolder, moveCategory: a.moveAccountingCategory,
  },
] as const;

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};
type Any = (...args: unknown[]) => Promise<unknown>;
const formActions = (g: (typeof GROUPS)[number]) => [g.update, g.move, g.archive, g.saveCategory, g.archiveCategory, g.moveFolder, g.moveCategory];

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: null, error: null };
  assertError = null;
  eqCalls.length = 0;
  inCalls.length = 0;
  for (const f of [rpc, audit, revalidatePath, guard, sign, readStored, removeUnfiled, sweep, fileIt]) f.mockReset();
  sign.mockResolvedValue({ signedUrl: "http://storage.test/sign" });
  readStored.mockResolvedValue({ size: 2048, contentType: "application/pdf", head: PDF_HEAD });
  removeUnfiled.mockResolvedValue(true);
  fileIt.mockResolvedValue({ id: FILE_ID });
});

describe.each(GROUPS)("$module guards", (g) => {
  it("every action asks for the module's edit before it reads the form", async () => {
    assertError = new ActionError("forbidden");
    const poisoned = { get: () => { throw new Error("form read before the guard"); } } as unknown as FormData;
    for (const act of [g.start, g.confirm]) await expect((act as Any)(poisoned)).rejects.toMatchObject({ code: "forbidden" });
    for (const act of formActions(g)) await expect((act as Any)({}, poisoned)).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledTimes(9);
    for (const call of guard.mock.calls) expect(call).toEqual([g.module, "edit"]);
  });
  it("a form of another room changes nothing", async () => {
    const f = form({ room_id: OTHER_ROOM, folder: g.folder });
    for (const act of [g.start, g.confirm]) expect(await (act as Any)(f)).toEqual({ error: "room_changed" });
    for (const act of formActions(g)) expect(await (act as Any)({}, f)).toMatchObject({ error: "room_changed" });
    expect(rpc).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
  it("a folder of the other module is refused", async () => {
    const f = { folder: g.foreign, name: "a.pdf", size: "2048", path: PATH, direction: "up" };
    for (const act of [g.start, g.confirm]) expect(await (act as Any)(form(f))).toEqual({ error: "invalid_input" });
    for (const act of [g.saveCategory, g.moveFolder]) expect(await (act as Any)({}, form(f))).toMatchObject({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
    expect(fileIt).not.toHaveBeenCalled();
  });
});

describe.each(GROUPS)("$module upload", (g) => {
  const base = () => ({ folder: g.folder, name: "scan.PDF", size: "2048" });
  it("start signs <room>/<uuid>.<ext> and audits nothing", async () => {
    const res = await g.start(form(base()));
    expect(res.ticket!.path).toMatch(new RegExp(`^${ROOM}/[0-9a-f-]{36}\\.pdf$`));
    expect(res.ticket!.contentType).toBe("application/pdf");
    expect(sign).toHaveBeenCalledWith(ROOM, res.ticket!.path);
    expect(audit).not.toHaveBeenCalled();
  });
  it("start refuses a bad file and a bad date before signing", async () => {
    expect(await g.start(form({ ...base(), name: "a.docx" }))).toEqual({ fieldErrors: { file: "file_type_not_allowed" } });
    expect(await g.start(form({ ...base(), expires_on: "2026-02-30" }))).toEqual({ fieldErrors: { expires_on: "invalid_date" } });
    expect(sign).not.toHaveBeenCalled();
  });
  it("confirm files the judged object and audits it", async () => {
    expect(await g.confirm(form({ ...base(), path: PATH, category: CAT, note: "n", expires_on: "2027-01-01" }))).toEqual({});
    expect(fileIt).toHaveBeenCalledWith(ROOM, "u1", { folder: g.folder, category: CAT, name: "scan.PDF", note: "n", documentDate: null, expiresOn: "2027-01-01", path: PATH, size: 2048, mime: "application/pdf" });
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: g.entity, entityId: FILE_ID, action: "create", payload: { name: "scan.PDF", folder: g.folder } });
    expect(revalidatePath).toHaveBeenCalledWith("/files");
  });
  it("a path outside the room is not read; a missing object says so", async () => {
    expect(await g.confirm(form({ ...base(), path: PATH.replace(ROOM, OTHER_ROOM) }))).toEqual({ error: "invalid_input" });
    expect(readStored).not.toHaveBeenCalled();
    readStored.mockResolvedValue(null);
    expect(await g.confirm(form({ ...base(), path: PATH }))).toEqual({ error: "document_file_missing" });
  });
  it("a refused object is removed, except one already filed", async () => {
    readStored.mockResolvedValue({ size: 2048, contentType: "application/pdf", head: new TextEncoder().encode("MZ not a pdf") });
    expect((await g.confirm(form({ ...base(), path: PATH }))).fieldErrors).toBeDefined();
    expect(removeUnfiled).toHaveBeenCalledWith(ROOM, PATH);
    readStored.mockResolvedValue({ size: 2048, contentType: "application/pdf", head: PDF_HEAD });
    removeUnfiled.mockClear();
    fileIt.mockResolvedValue({ error: { code: "23505", message: 'duplicate key "company_files_file_path_key"' } });
    expect(await g.confirm(form({ ...base(), path: PATH }))).toEqual({ error: "conflict" });
    expect(removeUnfiled).not.toHaveBeenCalled();
  });
});

describe.each(GROUPS)("$module file changes", (g) => {
  const found = () => { tableResults.company_file_list = [{ data: { id: FILE_ID, name: "Old", folder_key: g.folder }, error: null }]; };
  const base = { id: FILE_ID, updated_at: UPDATED };
  it("reads the file in the room and among this module's folders only", async () => {
    expect(await g.archive({}, form(base))).toMatchObject({ error: "not_found" });
    expect(eqCalls).toContainEqual(["company_file_list", "organization_id", ROOM]);
    const keys = inCalls.find((c) => c[0] === "company_file_list" && c[1] === "folder_key")![2] as string[];
    expect(keys).toContain(g.folder);
    expect(keys).not.toContain(g.foreign);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("update", async () => {
    found();
    expect(await g.update({}, form({ ...base, name: " New ", note: "", link_type: "load", link_id: CAT }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("company_file_update", { p_org: ROOM, p_file: FILE_ID, p_expected_updated_at: UPDATED, p_name: "New", p_note: null, p_document_date: null, p_expires_on: null, p_link_type: "load", p_link_id: CAT });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: g.entity, entityId: FILE_ID, action: "update" }));
  });
  it("update without a name is a field error and keeps what was typed", async () => {
    found();
    expect(await g.update({}, form({ ...base, name: " ", note: "kept" }))).toMatchObject({ fieldErrors: { name: "required" }, values: { note: "kept" } });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("move inside the group is one event; without consent across groups the database's question comes back", async () => {
    found();
    rpcResult = { data: g.folder, error: null };
    expect(await g.move({}, form({ ...base, folder: g.sibling }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("company_file_move", { p_org: ROOM, p_file: FILE_ID, p_expected_updated_at: UPDATED, p_folder: g.sibling, p_category: null, p_confirm: false });
    expect(audit.mock.calls.map((c) => [c[0].entityType, c[0].action])).toEqual([[g.entity, "move"]]);
    audit.mockClear();
    found();
    rpcResult = { data: null, error: { code: "P0001", message: "confirm_required" } };
    expect(await g.move({}, form({ ...base, folder: g.foreign }))).toMatchObject({ error: "confirm_required" });
    expect(audit).not.toHaveBeenCalled();
  });
  it("a confirmed move across groups is recorded for both groups' readers", async () => {
    found();
    rpcResult = { data: g.folder, error: null };
    expect(await g.move({}, form({ ...base, folder: g.foreign, confirm: "1" }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("company_file_move", expect.objectContaining({ p_folder: g.foreign, p_confirm: true }));
    expect(new Set(audit.mock.calls.map((c) => c[0].entityType))).toEqual(new Set(["company_file_safety", "company_file_accounting"]));
  });
  it("archive; a failed audit is said", async () => {
    found();
    audit.mockRejectedValue(new Error("x"));
    expect(await g.archive({}, form(base))).toMatchObject({ error: "audit_failed" });
    expect(rpc).toHaveBeenCalledWith("company_file_archive", { p_org: ROOM, p_file: FILE_ID, p_expected_updated_at: UPDATED });
    expect(revalidatePath).toHaveBeenCalledWith("/files");
  });
});

describe.each(GROUPS)("$module folders and categories", (g) => {
  const cat = () => { tableResults.company_file_categories = [{ data: { id: CAT, name: "Old", folder_key: g.folder }, error: null }]; };
  it("creates and renames a category", async () => {
    rpcResult = { data: CAT, error: null };
    expect(await g.saveCategory({}, form({ folder: g.folder, name: " Permits " }))).toEqual({});
    expect(rpc).toHaveBeenLastCalledWith("company_category_save", { p_org: ROOM, p_folder: g.folder, p_category: null, p_expected_updated_at: null, p_name: "Permits" });
    expect(audit).toHaveBeenLastCalledWith({ organizationId: ROOM, entityType: g.folderEntity, entityId: CAT, action: "create", payload: { folder: g.folder, name: "Permits" } });
    expect(await g.saveCategory({}, form({ folder: g.folder, name: "B", id: CAT, updated_at: UPDATED }))).toEqual({});
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: "update" }));
  });
  it("names a category that is empty, too long or taken", async () => {
    expect(await g.saveCategory({}, form({ folder: g.folder, name: " " }))).toMatchObject({ fieldErrors: { name: "required" } });
    expect(await g.saveCategory({}, form({ folder: g.folder, name: "x".repeat(61) }))).toMatchObject({ fieldErrors: { name: "category_name_too_long" } });
    rpcResult = { data: null, error: { code: "P0001", message: "name_taken" } };
    expect(await g.saveCategory({}, form({ folder: g.folder, name: "A" }))).toMatchObject({ fieldErrors: { name: "name_taken" } });
    expect(audit).not.toHaveBeenCalled();
  });
  it("archives and moves a category of this module's folders only", async () => {
    expect(await g.archiveCategory({}, form({ id: CAT, updated_at: UPDATED }))).toMatchObject({ error: "not_found" });
    expect(rpc).not.toHaveBeenCalled();
    cat();
    expect(await g.archiveCategory({}, form({ id: CAT, updated_at: UPDATED }))).toEqual({});
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ entityType: g.folderEntity, entityId: CAT, action: "archive" }));
    cat();
    rpcResult = { data: true, error: null };
    expect(await g.moveCategory({}, form({ id: CAT, direction: "down" }))).toEqual({});
    expect(rpc).toHaveBeenLastCalledWith("company_category_move", { p_org: ROOM, p_category: CAT, p_direction: "down" });
    expect(audit).toHaveBeenLastCalledWith(expect.objectContaining({ action: "reorder" }));
  });
  it("moves a folder; at the end nothing is recorded; a wrong direction is refused", async () => {
    rpcResult = { data: true, error: null };
    expect(await g.moveFolder({}, form({ folder: g.folder, direction: "up" }))).toEqual({});
    expect(audit).toHaveBeenCalledWith({ organizationId: ROOM, entityType: g.folderEntity, entityId: ROOM, action: "reorder", payload: { folder: g.folder, direction: "up" } });
    audit.mockClear();
    rpcResult = { data: false, error: null };
    expect(await g.moveFolder({}, form({ folder: g.folder, direction: "up" }))).toEqual({});
    expect(audit).not.toHaveBeenCalled();
    expect(await g.moveFolder({}, form({ folder: g.folder, direction: "left" }))).toMatchObject({ error: "invalid_input" });
  });
});

describe("searchFileLinks", () => {
  it("needs the linked record's own view right, and reads the room", async () => {
    tableResults.trucks = [{ data: [{ id: CAT, unit_number: "101" }], error: null }];
    expect(await a.searchFileLinks("truck", "10")).toEqual([{ value: CAT, label: "101" }]);
    expect(guard).toHaveBeenCalledWith("trucks", "view");
    expect(eqCalls).toContainEqual(["trucks", "organization_id", ROOM]);
  });
  it("a short query or an unknown type reads nothing", async () => {
    expect(await a.searchFileLinks("load", "1")).toEqual([]);
    await expect(a.searchFileLinks("customer" as never, "abc")).rejects.toMatchObject({ code: "invalid" });
    expect(eqCalls).toEqual([]);
  });
});
