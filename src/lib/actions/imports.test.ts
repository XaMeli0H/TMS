// The Import actions (Phase 12) against mocked guards, store and service: the
// guard names the section, the room is compared, a run is only the
// uploader's and only of the room, the file's own section needs its edit
// right, an apply happens once and is audited as "<section>_import".
const ROOM = "11111111-1111-4111-8111-111111111111";
const RUN = "33333333-3333-4333-8333-333333333333";

const guarded: string[] = [];
let assertError: Error | null = null;
let edit: Record<string, boolean> = {};
const audit = vi.fn();
const revalidatePath = vi.fn();
const { store, service } = vi.hoisted(() => ({
  store: {
  getImportRun: vi.fn(),
  createImportRun: vi.fn(),
  signImportUpload: vi.fn(),
  sweepOldImportFiles: vi.fn(),
  markImportPreviewed: vi.fn(),
  claimImportApply: vi.fn(),
  finishImportApply: vi.fn(),
  claimImportUndo: vi.fn(),
  finishImportUndo: vi.fn(),
  },
  service: { loadRunTable: vi.fn(), planTable: vi.fn(), applyPlan: vi.fn(), undoRun: vi.fn(), choosesAny: vi.fn() },
}));

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (module: string, level: string) => {
    guarded.push(`${module}:${level}`);
    if (assertError) throw assertError;
    return { userId: "u1", profile: { full_name: "Dana Whitfield" }, isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: [] }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, module: string, level: string) => level === "edit" && edit[module] === true }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/documents/imports", () => store);
vi.mock("@/lib/imports/service", () => service);

import { ActionError } from "./action-error";
import { applyImport, previewImport, startImportUpload, undoImport } from "./imports";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};
const run = (over: Record<string, unknown> = {}) => ({ id: RUN, organization_id: ROOM, section: "trailers", status: "previewed", created_by: "u1", file_name: "trailers.csv", file_kind: "csv", applied_at: new Date().toISOString(), result_rows: [], ...over });
const table = { section: "trailers", by: "headers", columns: [], fields: [], ignored: [], rows: [{ rowNumber: 2, recordId: null, cells: {} }] };
const plan = { section: "trailers", rows: [], counts: { new: 0, same: 0, fill: 0, update: 0, conflict: 0, error: 0 }, untouched: 0 };

beforeEach(() => {
  guarded.length = 0;
  assertError = null;
  edit = { trailers: true };
  for (const f of [audit, revalidatePath, ...Object.values(store), ...Object.values(service)]) f.mockReset();
  store.createImportRun.mockResolvedValue(true);
  store.signImportUpload.mockResolvedValue({ signedUrl: "http://storage.test/up" });
  store.sweepOldImportFiles.mockResolvedValue(0);
  store.markImportPreviewed.mockResolvedValue(true);
  store.claimImportApply.mockResolvedValue(true);
  store.claimImportUndo.mockResolvedValue(true);
  store.finishImportApply.mockResolvedValue(true);
  service.loadRunTable.mockResolvedValue({ ok: true, table });
  service.planTable.mockResolvedValue({ plan, records: new Map() });
  service.choosesAny.mockReturnValue(true);
});

describe("startImportUpload", () => {
  it("guards with the named section's edit right, before reading anything", async () => {
    assertError = new ActionError("forbidden");
    await expect(startImportUpload("trailers", form({ name: "t.csv", size: "10" }))).rejects.toThrow("forbidden");
    expect(guarded).toEqual(["trailers:edit"]);
    expect(store.createImportRun).not.toHaveBeenCalled();
  });

  it("refuses a section that is not importable before the guard (never 'admin')", async () => {
    await expect(startImportUpload("admin", form({ name: "t.csv", size: "10" }))).rejects.toThrow("invalid_input");
    expect(guarded).toEqual([]);
  });

  it("compares the room, checks the file, opens the run in the room and signs its object", async () => {
    expect(await startImportUpload("trailers", form({ room_id: "22222222-2222-4222-8222-222222222222", name: "t.csv", size: "10" }))).toEqual({ error: "room_changed" });
    expect(await startImportUpload("trailers", form({ name: "t.pdf", size: "10" }))).toEqual({ fieldErrors: { file: "import_file_type" } });
    const ok = await startImportUpload("trailers", form({ name: "Trailers.csv", size: "10" }));
    expect(ok.ticket).toMatchObject({ signedUrl: "http://storage.test/up", contentType: "text/csv" });
    const [org, opened] = store.createImportRun.mock.calls[0];
    expect(org).toBe(ROOM);
    expect(opened).toMatchObject({ id: ok.ticket!.runId, path: `${ROOM}/${ok.ticket!.runId}/Trailers.csv`, kind: "csv", size: 10, userId: "u1", userName: "Dana Whitfield" });
    expect(store.sweepOldImportFiles).toHaveBeenCalledWith(ROOM);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("previewImport", () => {
  it("only the uploader's open run of the room", async () => {
    store.getImportRun.mockResolvedValue(run({ created_by: "someone else" }));
    expect(await previewImport("trailers", form({ run_id: RUN }))).toEqual({ error: "import_run_gone" });
    store.getImportRun.mockResolvedValue(run({ status: "applied" }));
    expect(await previewImport("trailers", form({ run_id: RUN }))).toEqual({ error: "import_run_gone" });
    expect(await previewImport("trailers", form({ run_id: "not-a-uuid" }))).toEqual({ error: "import_run_gone" });
    expect(store.getImportRun.mock.calls.every((c) => c[0] === ROOM)).toBe(true);
  });

  it("asks for a section the headers could not tell, offering only sections the person may import", async () => {
    store.getImportRun.mockResolvedValue(run({ section: null, status: "uploaded" }));
    service.loadRunTable.mockResolvedValue({ ok: false, code: "import_section_unknown", headers: ["Unit", "VIN"] });
    edit = { trailers: true, trucks: true };
    const r = await previewImport("trailers", form({ run_id: RUN }));
    expect(r.needsSection).toEqual({ runId: RUN, fileName: "trailers.csv", headers: ["Unit", "VIN"], options: ["trucks", "trailers"] });
  });

  it("a file of a section the person may not edit is refused, whatever section opened the wizard", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "uploaded" }));
    service.loadRunTable.mockResolvedValue({ ok: true, table: { ...table, section: "drivers" } });
    expect(await previewImport("trailers", form({ run_id: RUN }))).toEqual({ error: "import_section_forbidden" });
    expect(service.planTable).not.toHaveBeenCalled();
    // A chosen section without the right is ignored.
    await previewImport("trailers", form({ run_id: RUN, section: "drivers" }));
    expect(service.loadRunTable.mock.calls.at(-1)?.[2]).toBeNull();
  });

  it("returns the plan and records the section and the row count", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "uploaded" }));
    const r = await previewImport("trailers", form({ run_id: RUN, edits: JSON.stringify({ "2:vin": "1JJV532D5KL123456", bad: "x" }) }));
    expect(r.preview).toMatchObject({ runId: RUN, section: "trailers", fileName: "trailers.csv" });
    expect(store.markImportPreviewed).toHaveBeenCalledWith(ROOM, RUN, "trailers", 1);
    expect(service.planTable.mock.calls[0][3]).toEqual({ "2:vin": "1JJV532D5KL123456" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("applyImport", () => {
  it("applies a previewed run of that section once, and audits it as trailer_import", async () => {
    store.getImportRun.mockResolvedValue(run());
    service.applyPlan.mockResolvedValue([
      { row: 2, outcome: "created", record: "T-900", record_id: "44444444-4444-4444-8444-444444444444", reason: "New" },
      { row: 3, outcome: "not_chosen", record: "T-901", record_id: null, reason: null },
    ]);
    const r = await applyImport("trailers", form({ run_id: RUN, rows: "[2, -1, 2.5]" }));
    expect(guarded).toEqual(["trailers:edit"]);
    expect(r.result?.counts).toEqual({ created: 1, filled: 0, updated: 0, same: 0, not_chosen: 1, conflict: 0, error: 0, failed: 0, skipped: 0 });
    expect([...service.applyPlan.mock.calls[0][5]]).toEqual([2]);
    expect(store.claimImportApply).toHaveBeenCalledWith(ROOM, RUN, "trailers");
    expect(store.finishImportApply).toHaveBeenCalledWith(ROOM, RUN, r.result!.counts, r.result!.rows);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ROOM, entityType: "trailer_import", entityId: RUN, action: "import.applied", payload: expect.objectContaining({ record_ids: ["44444444-4444-4444-8444-444444444444"] }) }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/trailers");
  });

  it("FL-6: a choice that writes nothing is refused before the run is claimed", async () => {
    store.getImportRun.mockResolvedValue(run());
    service.choosesAny.mockReturnValue(false);
    expect(await applyImport("trailers", form({ run_id: RUN, rows: "[]" }))).toEqual({ error: "import_nothing_chosen" });
    expect([...service.choosesAny.mock.calls[0][1]]).toEqual([]);
    expect(store.claimImportApply).not.toHaveBeenCalled();
    expect(service.applyPlan).not.toHaveBeenCalled();
    expect(store.finishImportApply).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses a run of another section, someone else's run, and a second apply", async () => {
    store.getImportRun.mockResolvedValue(run({ section: "trucks" }));
    expect(await applyImport("trailers", form({ run_id: RUN }))).toEqual({ error: "import_run_gone" });
    store.getImportRun.mockResolvedValue(run({ created_by: "u2" }));
    expect(await applyImport("trailers", form({ run_id: RUN }))).toEqual({ error: "import_run_gone" });
    store.getImportRun.mockResolvedValue(run());
    store.claimImportApply.mockResolvedValue(false);
    expect(await applyImport("trailers", form({ run_id: RUN }))).toEqual({ error: "import_already_applied" });
    expect(service.applyPlan).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("undoImport", () => {
  it("anyone with the section's edit right undoes an applied run within 30 days, once", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "applied", created_by: "u2" }));
    service.undoRun.mockResolvedValue({ restored: 1, archived: 2, changed_since: [], failed: [], in_use: [] });
    const r = await undoImport("trailers", {}, form({ run_id: RUN }));
    // FL-12: the result keeps who undid it.
    expect(r.done).toEqual({ restored: 1, archived: 2, changed_since: [], failed: [], in_use: [], by_name: "Dana Whitfield" });
    expect(store.finishImportUndo).toHaveBeenCalledWith(ROOM, RUN, r.done);
    expect(store.claimImportUndo).toHaveBeenCalledWith(ROOM, expect.objectContaining({ id: RUN, status: "applied" }), "u1", expect.any(Date));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: "trailer_import", action: "import.undone" }));
  });

  it("0031: not while an apply is still writing; a run stalled in applying for 10 minutes is undone", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "applying", applied_at: null, apply_started_at: new Date(Date.now() - 60_000).toISOString() }));
    expect(await undoImport("trailers", {}, form({ run_id: RUN }))).toEqual({ error: "import_still_applying" });
    expect(store.claimImportUndo).not.toHaveBeenCalled();
    const started = new Date(Date.now() - 11 * 60_000).toISOString();
    store.getImportRun.mockResolvedValue(run({ status: "applying", applied_at: null, apply_started_at: started }));
    service.undoRun.mockResolvedValue({ restored: 0, archived: 1, changed_since: [], failed: [], in_use: [] });
    const r = await undoImport("trailers", {}, form({ run_id: RUN }));
    expect(r.error).toBeUndefined();
    const [, claimed, , before] = store.claimImportUndo.mock.calls[0];
    expect(claimed).toMatchObject({ status: "applying", apply_started_at: started });
    expect((before as Date).getTime()).toBeLessThanOrEqual(Date.now() - 10 * 60_000);
    expect(service.undoRun).toHaveBeenCalledOnce();
  });

  it("0031: an apply whose run an undo took meanwhile says so and keeps its result", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "previewed" }));
    store.finishImportApply.mockResolvedValue(false);
    service.applyPlan.mockResolvedValue([{ row: 2, outcome: "created", record: "T-900", record_id: "44444444-4444-4444-8444-444444444444", reason: "New" }]);
    const r = await applyImport("trailers", form({ run_id: RUN, rows: "[2]" }));
    expect(r.error).toBe("import_run_gone");
    expect(r.result?.counts.created).toBe(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it("not after 30 days, not twice, not another section's run", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "applied", applied_at: "2020-01-01T00:00:00Z" }));
    expect(await undoImport("trailers", {}, form({ run_id: RUN }))).toEqual({ error: "import_undo_closed" });
    store.getImportRun.mockResolvedValue(run({ status: "previewed" }));
    expect(await undoImport("trailers", {}, form({ run_id: RUN }))).toEqual({ error: "import_run_gone" });
    store.getImportRun.mockResolvedValue(run({ status: "applied", section: "trucks" }));
    expect(await undoImport("trailers", {}, form({ run_id: RUN }))).toEqual({ error: "import_run_gone" });
    expect(service.undoRun).not.toHaveBeenCalled();
  });

  it("FL-9: a run undone meanwhile says so and refreshes History", async () => {
    store.getImportRun.mockResolvedValue(run({ status: "undone" }));
    expect(await undoImport("trailers", {}, form({ run_id: RUN }))).toEqual({ error: "import_already_undone", alreadyUndone: true });
    expect(revalidatePath).toHaveBeenCalledWith("/import/runs");
    // Lost the claim to another undo between the read and the claim.
    store.getImportRun.mockResolvedValueOnce(run({ status: "applied" })).mockResolvedValueOnce(run({ status: "undone" }));
    store.claimImportUndo.mockResolvedValue(false);
    expect(await undoImport("trailers", {}, form({ run_id: RUN }))).toEqual({ error: "import_already_undone", alreadyUndone: true });
    expect(service.undoRun).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});
