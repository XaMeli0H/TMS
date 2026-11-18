import { APPLY_STALL_MINUTES, applyStalled, planUndo, runUndo, sameInstant, undoOpen, type UndoSnapshot } from "./undo";

const AFTER = "2026-11-16T15:00:00.123456+00:00";
const LATER = "2026-11-16T16:00:00.5+00:00";

const snap = (over: Partial<UndoSnapshot>): UndoSnapshot => ({
  id: "s1",
  record_id: "r1",
  action: "filled",
  before: { id: "r1", vin: null, make: "Volvo", model: null },
  changed_fields: ["vin", "model"],
  state: "written",
  after_updated_at: AFTER,
  undo_state: null,
  ...over,
});

describe("sameInstant", () => {
  it("compares to the microsecond across spellings", () => {
    expect(sameInstant("2026-11-16T15:00:00.12+00:00", "2026-11-16T15:00:00.120000Z")).toBe(true);
    expect(sameInstant("2026-11-16 09:00:00-06", "2026-11-16T15:00:00+00:00")).toBe(true);
    expect(sameInstant("2026-11-16T15:00:00.123456+00:00", "2026-11-16T15:00:00.123457+00:00")).toBe(false);
    expect(sameInstant(null, AFTER)).toBe(false);
    expect(sameInstant("soon", "soon")).toBe(false);
  });
});

describe("undoOpen", () => {
  it("is open for 30 days after the apply", () => {
    const applied = "2026-11-01T12:00:00Z";
    expect(undoOpen(applied, new Date("2026-12-01T11:59:00Z"))).toBe(true);
    expect(undoOpen(applied, new Date("2026-12-01T12:01:00Z"))).toBe(false);
    expect(undoOpen(null, new Date())).toBe(false);
  });
});

describe("planUndo", () => {
  it("puts back the changed fields of a filled or updated record nobody changed since", () => {
    const steps = planUndo([snap({})], new Map([["r1", { id: "r1", updated_at: AFTER, archived_at: null }]]));
    expect(steps).toEqual([{ snapshot: "s1", recordId: "r1", kind: "restore", values: { vin: null, model: null }, expectedUpdatedAt: AFTER }]);
  });

  it("archives a created record, leaves an already archived one", () => {
    const created = snap({ action: "created", before: null, changed_fields: [] });
    expect(planUndo([created], new Map([["r1", { id: "r1", updated_at: AFTER, archived_at: null }]]))).toEqual([{ snapshot: "s1", recordId: "r1", kind: "archive" }]);
    expect(planUndo([created], new Map([["r1", { id: "r1", updated_at: AFTER, archived_at: "2026-11-16T15:00:00Z" }]]))[0].kind).toBe("nothing");
  });

  it("FL-11: leaves a created record that is in use now; a filled one in use is still put back", () => {
    const created = snap({ action: "created", before: null, changed_fields: [] });
    const now = new Map([["r1", { id: "r1", updated_at: AFTER, archived_at: null }]]);
    expect(planUndo([created], now, new Set(["r1"]))).toEqual([{ snapshot: "s1", recordId: "r1", kind: "in_use" }]);
    expect(planUndo([snap({})], now, new Set(["r1"]))[0].kind).toBe("restore");
  });

  it("names a record changed since, gone, or archived after a fill, and touches nothing", () => {
    expect(planUndo([snap({})], new Map([["r1", { id: "r1", updated_at: LATER, archived_at: null }]]))[0].kind).toBe("changed_since");
    expect(planUndo([snap({})], new Map())[0].kind).toBe("changed_since");
    expect(planUndo([snap({})], new Map([["r1", { id: "r1", updated_at: AFTER, archived_at: "2026-11-16T15:00:00Z" }]]))[0].kind).toBe("changed_since");
  });

  it("skips snapshots that were never written or are already undone", () => {
    const now = new Map([["r1", { id: "r1", updated_at: AFTER, archived_at: null }]]);
    expect(planUndo([snap({ state: "pending" }), snap({ state: "failed" }), snap({ undo_state: "restored" }), snap({ record_id: null })], now)).toEqual([]);
  });
});

describe("a run still applying (0031)", () => {
  const now = new Date("2026-11-18T12:00:00Z");
  const at = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

  it("stalls after APPLY_STALL_MINUTES, not before", () => {
    expect(APPLY_STALL_MINUTES).toBe(10);
    expect(applyStalled(at(9.9), now)).toBe(false);
    expect(applyStalled(at(10), now)).toBe(true);
    expect(applyStalled(null, now)).toBe(false);
  });

  it("is undone only once stalled; applied runs within 30 days; undone runs never again", () => {
    expect(runUndo({ status: "applying", applied_at: null, apply_started_at: at(2) }, now)).toBe("applying");
    expect(runUndo({ status: "applying", applied_at: null, apply_started_at: at(11) }, now)).toBe("open");
    expect(runUndo({ status: "applying", applied_at: null, apply_started_at: at(31 * 24 * 60) }, now)).toBe("closed");
    expect(runUndo({ status: "applied", applied_at: at(60) }, now)).toBe("open");
    expect(runUndo({ status: "applied", applied_at: at(31 * 24 * 60) }, now)).toBe("closed");
    expect(runUndo({ status: "undone", applied_at: at(60) }, now)).toBe("undone");
    expect(runUndo({ status: "previewed", applied_at: null }, now)).toBe("none");
  });
});
