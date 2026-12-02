// The audit payload of a load's edit (A1, addition 2): a save that changes nothing writes no row.
import { loadUpdatePayload, type ChangeCharge, type ChangeStop } from "./load-changes";

const FIELDS = ["customer_id", "notes", "weight_lb"] as const;
const stop = (id: string, patch: Partial<ChangeStop> = {}): ChangeStop => ({
  id, stop_type: "pickup", place_id: "p1", appointment_start: "2026-11-16T15:00:00Z", appointment_end: null, reference: null, notes: null, ...patch,
});
const charge = (id: string, cents: number): ChangeCharge => ({ id, kind: "linehaul", amount_cents: cents, description: null });
const side = (patch: { load?: Record<string, unknown>; stops?: ChangeStop[]; charges?: ChangeCharge[] } = {}) => ({
  load: { customer_id: "c1", notes: null, weight_lb: 40000, ...patch.load },
  stops: patch.stops ?? [stop("s1"), stop("s2", { stop_type: "delivery" })],
  charges: patch.charges ?? [charge("k1", 100), charge("k2", 200)],
});

describe("loadUpdatePayload", () => {
  it("nothing changed: null (no audit row), also when a time is written in another offset", () => {
    expect(loadUpdatePayload(FIELDS, side(), side())).toBeNull();
    expect(loadUpdatePayload(FIELDS, side(), side({ stops: [stop("s1", { appointment_start: "2026-11-16T09:00:00-06:00" }), stop("s2", { stop_type: "delivery" })] }))).toBeNull();
    // A field the form does not post (absent) equals a null one.
    expect(loadUpdatePayload(FIELDS, side({ load: { notes: undefined } }), side())).toBeNull();
  });

  it("a changed field, stop or charge, or a reorder of the charges: a payload", () => {
    expect(loadUpdatePayload(FIELDS, side(), side({ load: { notes: "Gate 4" } }))).toEqual({ changes: { notes: { from: null, to: "Gate 4" } } });
    expect(loadUpdatePayload(FIELDS, side(), side({ stops: [stop("s1", { reference: "PO 7" }), stop("s2", { stop_type: "delivery" })] }))).toEqual({ changes: { stops: { from: 2, to: 2 } } });
    expect(loadUpdatePayload(FIELDS, side(), side({ charges: [charge("k1", 150), charge("k2", 200)] }))).toEqual({ changes: { charges: { from: 300, to: 350 } } });
    expect(loadUpdatePayload(FIELDS, side(), side({ charges: [charge("k2", 200), charge("k1", 100)] }))).toEqual({ changes: {}, charges_reordered: true });
  });

  it("switching a stop to FCFS is a stop change (group 3, point 5)", () => {
    expect(loadUpdatePayload(FIELDS, side(), side({ stops: [stop("s1", { fcfs: true }), stop("s2", { stop_type: "delivery" })] }))).toEqual({ changes: { stops: { from: 2, to: 2 } } });
  });
});
