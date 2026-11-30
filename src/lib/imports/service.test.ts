import type { SupabaseClient } from "@supabase/supabase-js";
import type { SnapshotRow } from "@/lib/documents/imports";
import { insertRecord, setArchived, updateRecord } from "@/lib/masterdata/mutate";
import type { ImportRun } from "@/types/database";
import { ORG, trailer, V1 } from "./fixtures/records";
import { planImport, type StoredRecord } from "./match";
import { applyPlan, choosesAny, undoRun } from "./service";
import { buildTable } from "./table";

// The apply and the undo of Import against mocked writes (the forms' own
// insertRecord / updateRecord / setArchived) and a mocked snapshot store:
// snapshots are saved before the records are written, every chosen row gets
// its own outcome, a failure does not stop the others, and undo puts back
// only what nobody changed since.

const events: string[] = [];
const saved: SnapshotRow[][] = [];
let stored: SnapshotRow[] = [];
let states: { id: string; updated_at: string; archived_at: string | null }[] = [];
let inUse = new Set<string>();

vi.mock("@/lib/documents/imports", () => ({
  saveSnapshots: vi.fn(async (_org: string, rows: SnapshotRow[]) => {
    events.push(`snapshots:${rows.map((r) => `${r.row_number}=${r.state}`).join(",")}`);
    saved.push(rows.map((r) => ({ ...r })));
  }),
  readSnapshots: vi.fn(async () => stored),
  readRecordsInUse: vi.fn(async (_org: string, _section: string, ids: string[]) => new Set(ids.filter((id) => inUse.has(id)))),
  downloadImportFile: vi.fn(),
}));
vi.mock("./records", () => ({ readRecordStates: vi.fn(async () => states), readSectionRecords: vi.fn() }));
vi.mock("@/lib/masterdata/mutate", () => ({ insertRecord: vi.fn(), updateRecord: vi.fn(), setArchived: vi.fn() }));

const insert = vi.mocked(insertRecord);
const update = vi.mocked(updateRecord);
const archive = vi.mocked(setArchived);
const ctx = { supabase: {} as SupabaseClient, organizationId: ORG };
const RUN = "00000000-0000-4000-8000-0000000000f1";
const NEW_ID = "00000000-0000-4000-8000-0000000000e1";
const AFTER = "2026-11-16T15:00:00.111111+00:00";

beforeEach(() => {
  events.length = 0;
  saved.length = 0;
  insert.mockReset();
  update.mockReset();
  archive.mockReset();
  inUse = new Set();
});

function planOf(rows: unknown[][], records: StoredRecord[]) {
  const built = buildTable({ rows: [["Unit", "Type", "Plate", "Make"], ...(rows as string[][])], marker: "trailers" });
  if (!built.ok) throw new Error(built.code);
  return planImport(built.table, records, "2026-11-16");
}

describe("applyPlan", () => {
  const t501 = trailer({ unit_number: "T-501", plate_number: null, make: "Wabash" });
  const t502 = trailer({ unit_number: "T-502", plate_number: null });
  const records = new Map([t501, t502].map((r) => [r.id, r]));
  const plan = planOf(
    [
      ["T-900", "Reefer", "", ""], // 2 new
      ["T-501", "", "AB 1234", "Utility"], // 3 fill plate, keep make
      ["T-502", "", "CD 5678", ""], // 4 fill, but stale at write time
      ["T-501x", "Boxcar", "", ""], // 5 error (type)
      ["T-901", "", "", ""], // 6 new, not chosen
      ["T-502", "", "", ""], // 7 duplicate of row 4 → conflict
    ],
    [t501, t502],
  );

  it("saves the snapshots first, writes each chosen row through the forms' path, and says what happened to every row", async () => {
    insert.mockImplementation(async (_c, _t, _v, opts) => {
      events.push("insert");
      opts?.written?.({ id: NEW_ID, updatedAt: AFTER });
      return { ok: true, id: NEW_ID };
    });
    update.mockImplementation(async (_c, _t, id, _at, _v, opts) => {
      events.push(`update:${id === t501.id ? "T-501" : "T-502"}`);
      if (id === t502.id) return { ok: false, state: { error: "stale_record" } };
      opts?.written?.({ id, updatedAt: AFTER });
      return { ok: true, id };
    });

    const rows = await applyPlan(ctx, "trailers", RUN, plan, records, new Set([2, 3, 4, 5, 7]));
    // FL-10: each row says what it was; only the unticked writable row is "not chosen".
    expect(rows.map((r) => [r.row, r.outcome, r.record])).toEqual([
      [2, "created", "T-900"],
      [3, "filled", "T-501"],
      [4, "conflict", "T-502"],
      [5, "error", "T-501x"],
      [6, "not_chosen", "T-901"],
      [7, "conflict", "T-502"],
    ]);
    // Rows 4 and 7 repeat T-502: both are conflicts, so only rows 2 and 3 are written.
    expect(rows[2].reason).toBe("Another row of this file has the same unit number (row 7).");
    expect(rows[3].reason).toBe("Type: Use one of: Dry van, Reefer, Flatbed, Step deck, Other.");
    expect(rows[4].reason).toBeNull();
    expect(events).toEqual(["snapshots:2=pending,3=pending", "insert", "update:T-501", "snapshots:2=written,3=written"]);

    const [before, after] = saved;
    expect(before.map((s) => [s.action, s.record_id, s.before === null, s.changed_fields])).toEqual([
      ["created", null, true, []],
      ["filled", t501.id, false, ["plate_number"]],
    ]);
    expect(before[1].before).toMatchObject({ id: t501.id, updated_at: V1, plate_number: null, make: "Wabash" });
    expect(after.map((s) => [s.state, s.record_id, s.after_updated_at])).toEqual([
      ["written", NEW_ID, AFTER],
      ["written", t501.id, AFTER],
    ]);
    // Every write is marked with the run, and the update writes only the filled field at the version read.
    expect(insert.mock.calls[0][3]?.audit).toEqual({ source: "import", import_run_id: RUN });
    expect(update.mock.calls[0].slice(2, 5)).toEqual([t501.id, V1, { plate_number: "AB 1234" }]);
  });

  it("FL-10: an Already there row is Already there, ticked or not; nothing chosen writes nothing", async () => {
    const p = planOf([["T-501", "", "", "Wabash"], ["T-903", "", "", ""]], [t501, t502]);
    expect(p.rows.map((r) => r.label)).toEqual(["same", "new"]);
    const rows = await applyPlan(ctx, "trailers", RUN, p, records, new Set([2]));
    expect(rows.map((r) => r.outcome)).toEqual(["same", "not_chosen"]);
    expect(choosesAny(p, new Set())).toBe(false);
    expect(choosesAny(p, new Set([2]))).toBe(false);
    expect(choosesAny(p, new Set([3]))).toBe(true);
  });

  it("a write refused by the database or changed meanwhile fails alone", async () => {
    const p = planOf([["T-900", "", "", ""], ["T-902", "", "", ""], ["T-502", "", "CD 5678", ""]], [t501, t502]);
    insert.mockImplementationOnce(async () => ({ ok: false, state: { fieldErrors: { unit_number: "duplicate" } } }));
    insert.mockImplementationOnce(async (_c, _t, _v, opts) => {
      opts?.written?.({ id: NEW_ID, updatedAt: AFTER });
      return { ok: false, state: { error: "audit_failed", saved: { id: NEW_ID, updatedAt: AFTER } } };
    });
    update.mockImplementationOnce(async () => ({ ok: false, state: { error: "stale_record" } }));
    const rows = await applyPlan(ctx, "trailers", RUN, p, records, new Set([2, 3, 4]));
    expect(rows.map((r) => [r.outcome, r.reason])).toEqual([
      ["failed", "Unit number: Already used by another record in your company."],
      ["created", "The change was saved but not recorded in the history. Tell your admin."],
      ["failed", "Someone changed this record meanwhile. Upload the file again."],
    ]);
    expect(saved[1].map((s) => s.state)).toEqual(["failed", "written", "failed"]);
  });
});

describe("undoRun", () => {
  const run = { id: RUN, organization_id: ORG, section: "trailers", status: "applied", result_rows: [{ row: 2, outcome: "created", record: "T-900", record_id: NEW_ID, reason: null }] } as unknown as ImportRun & { section: "trailers" };
  const snap = (over: Partial<SnapshotRow>): SnapshotRow => ({
    id: "s",
    organization_id: ORG,
    run_id: RUN,
    row_number: 2,
    record_id: NEW_ID,
    action: "created",
    before: null,
    changed_fields: [],
    state: "written",
    after_updated_at: AFTER,
    undo_state: null,
    undone_at: null,
    ...over,
  });

  it("archives created records, puts back filled ones, names those changed since", async () => {
    const filled = "00000000-0000-4000-8000-0000000000e2";
    const touched = "00000000-0000-4000-8000-0000000000e3";
    stored = [
      snap({ id: "s1" }),
      snap({ id: "s2", row_number: 3, record_id: filled, action: "filled", before: { plate_number: null, make: "Wabash" }, changed_fields: ["plate_number"] }),
      snap({ id: "s3", row_number: 4, record_id: touched, action: "updated", before: { make: "Utility" }, changed_fields: ["make"] }),
    ];
    states = [
      { id: NEW_ID, updated_at: AFTER, archived_at: null },
      { id: filled, updated_at: AFTER, archived_at: null },
      { id: touched, updated_at: "2026-11-17T09:00:00+00:00", archived_at: null },
    ];
    archive.mockResolvedValue({ ok: true, id: NEW_ID });
    update.mockResolvedValue({ ok: true, id: filled });
    const done = await undoRun(ctx, { ...run, result_rows: [...run.result_rows, { row: 4, outcome: "updated", record: "T-777", record_id: touched, reason: null }] });
    expect(done).toEqual({ restored: 1, archived: 1, changed_since: ["T-777"], failed: [], in_use: [] });
    expect(archive.mock.calls[0].slice(2, 4)).toEqual([NEW_ID, true]);
    expect(archive.mock.calls[0][4]?.audit).toEqual({ source: "import_undo", import_run_id: RUN });
    expect(update.mock.calls[0].slice(2, 5)).toEqual([filled, AFTER, { plate_number: null }]);
    expect(saved.at(-1)!.map((s) => [s.id, s.undo_state])).toEqual([
      ["s1", "archived"],
      ["s2", "restored"],
      ["s3", "changed_since"],
    ]);
  });

  it("FL-11: a created record in use now (held by a driver, named by a load) is not archived and is named", async () => {
    stored = [snap({ id: "s1" })];
    states = [{ id: NEW_ID, updated_at: AFTER, archived_at: null }];
    inUse = new Set([NEW_ID]);
    expect(await undoRun(ctx, run)).toEqual({ restored: 0, archived: 0, changed_since: [], failed: [], in_use: ["T-900"] });
    expect(archive).not.toHaveBeenCalled();
  });

  it("a record the database refuses to archive (on an active load) counts as in use", async () => {
    stored = [snap({ id: "s1" })];
    states = [{ id: NEW_ID, updated_at: AFTER, archived_at: null }];
    archive.mockResolvedValue({ ok: false, state: { error: "trailer_on_active_load" } });
    expect(await undoRun(ctx, run)).toEqual({ restored: 0, archived: 0, changed_since: [], failed: [], in_use: ["T-900"] });
  });
});

// ── Fleet feedback (0032): a unit with the room's own type ──
describe("0032: apply and undo keep a picker and its option column together", () => {
  const OPT = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
  const own = trailer({ unit_number: "T-600", equipment_type: "custom", equipment_type_option_id: OPT });

  it("a preset over an own type writes, snapshots and records the option column with it", async () => {
    const built = buildTable({ rows: [["Record ID", "Unit", "Type"], [own.id, "T-600", "Reefer"]], marker: "trailers" });
    if (!built.ok) throw new Error(built.code);
    const p = planImport(built.table, [own], "2026-11-16");
    update.mockImplementation(async (_c, _t, id, _at, _v, opts) => {
      opts?.written?.({ id, updatedAt: AFTER });
      return { ok: true, id };
    });
    const rows = await applyPlan(ctx, "trailers", RUN, p, new Map([[own.id, own]]), new Set([2]));
    expect(rows[0]).toMatchObject({ outcome: "updated", record_id: own.id });
    expect(update.mock.calls[0][4]).toEqual({ equipment_type: "reefer", equipment_type_option_id: null });
    const snapshot = saved[0][0];
    expect(snapshot.changed_fields).toEqual(["equipment_type", "equipment_type_option_id"]);
    expect(snapshot.before).toMatchObject({ equipment_type: "custom", equipment_type_option_id: OPT, ownership_option_id: null });
  });

  const run = { id: RUN, organization_id: ORG, section: "trailers", status: "applied", result_rows: [{ row: 2, outcome: "updated", record: "T-600", record_id: own.id, reason: null }] } as unknown as ImportRun & {
    section: "trailers";
  };
  const snapshot: SnapshotRow = {
    id: "s9",
    organization_id: ORG,
    run_id: RUN,
    row_number: 2,
    record_id: own.id,
    action: "updated",
    before: { id: own.id, updated_at: V1, equipment_type: "custom", equipment_type_option_id: OPT },
    changed_fields: ["equipment_type", "equipment_type_option_id"],
    state: "written",
    after_updated_at: AFTER,
    undo_state: null,
    undone_at: null,
  };

  it("undo puts the own type back whole", async () => {
    stored = [snapshot];
    states = [{ id: own.id, updated_at: AFTER, archived_at: null }];
    update.mockResolvedValue({ ok: true, id: own.id });
    expect(await undoRun(ctx, run)).toEqual({ restored: 1, archived: 0, changed_since: [], failed: [], in_use: [] });
    expect(update.mock.calls[0][4]).toEqual({ equipment_type: "custom", equipment_type_option_id: OPT });
  });

  it("an own type archived since is changed since, not a failure", async () => {
    stored = [snapshot];
    states = [{ id: own.id, updated_at: AFTER, archived_at: null }];
    update.mockResolvedValue({ ok: false, state: { fieldErrors: { equipment_type: "fleet_option_archived" } } });
    expect(await undoRun(ctx, run)).toEqual({ restored: 0, archived: 0, changed_since: ["T-600"], failed: [], in_use: [] });
  });
});
