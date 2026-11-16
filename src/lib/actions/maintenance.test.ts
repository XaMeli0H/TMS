// The maintenance actions against a mocked Supabase client: the guard runs
// first and its refusal reaches the caller; the room is the session's (never
// a posted one); the form is checked before any write; the database's codes
// land on their fields; every change is audited, and a failed audit says so;
// an edit is saved against the version the form saw.
const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const TRUCK = "44444444-4444-4444-8444-444444444444";
const RO = "55555555-5555-4555-8555-555555555555";
const UPDATED = "2026-11-16T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: null, error: null };
const rpc = vi.fn();
const calls: [string, string, unknown[]][] = [];
const audit = vi.fn();
const redirect = vi.fn();

function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "maybeSingle", "single", "insert", "update"]) {
    b[m] = (...a: unknown[]) => {
      calls.push([table, m, a]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirect(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
let assertError: Error | null = null;
const guard = vi.fn();
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (module: string, level: string) => {
    guard(module, level);
    if (assertError) throw assertError;
    return { userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: ["maintenance"] }, member: { id: "m1" }, timezone: "America/Chicago" };
  },
}));
let auditError: Error | null = null;
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: async (e: unknown) => {
    audit(e);
    if (auditError) throw auditError;
  },
}));
vi.mock("@/lib/format/datetime", async (orig) => ({ ...(await orig<typeof import("@/lib/format/datetime")>()), todayIn: () => "2026-11-16" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { ActionError } from "./action-error";
import { advanceRepairOrder, cancelRepairOrder, saveRepairOrder, stepBackRepairOrder } from "./maintenance";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ room_id: ROOM, ...fields })) f.set(k, v);
  return f;
};
const report = { unit: `truck:${TRUCK}`, problem: "Air leak", kind: "repair", urgency: "urgent", reported_on: "2026-11-16", parts: "", labor: "" };
const stored = (status: string, extra: Record<string, unknown> = {}) => ({
  data: {
    id: RO, ro_number: "RO-2611-0007", unit_type: "truck", status, updated_at: UPDATED, problem: "Air leak", kind: "repair", urgency: "urgent", reported_by: null,
    reported_on: "2026-11-10", vendor: null, scheduled_on: "2026-11-12", odometer_mi: null, parts_cents: null, labor_cents: null, vendor_invoice_number: null, notes: null, ...extra,
  },
  error: null,
});
/** The table was read or updated in the session's room (and never in another). */
const roomBound = (table: string) => {
  const rooms = calls.filter(([t, m, a]) => t === table && m === "eq" && a[0] === "organization_id").map(([, , a]) => a[1]);
  expect(rooms.length).toBeGreaterThan(0);
  expect(new Set(rooms)).toEqual(new Set([ROOM]));
};

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: null, error: null };
  assertError = null;
  auditError = null;
  calls.length = 0;
  for (const f of [rpc, audit, guard, redirect]) f.mockReset();
});

describe("saveRepairOrder", () => {
  it("asks for maintenance edit first; the guard's refusal reaches the caller untouched", async () => {
    assertError = new ActionError("forbidden");
    await expect(saveRepairOrder({}, form(report))).rejects.toMatchObject({ code: "forbidden" });
    expect(guard).toHaveBeenCalledWith("maintenance", "edit");
    expect(calls).toEqual([]);
  });

  it("refuses another room's form, a missing unit and bad fields before writing", async () => {
    expect(await saveRepairOrder({}, form({ ...report, room_id: OTHER_ROOM }))).toEqual({ error: "room_changed" });
    expect(await saveRepairOrder({}, form({ ...report, unit: "", problem: "" }))).toMatchObject({ fieldErrors: { unit: "unit_required", problem: "required" } });
    expect(await saveRepairOrder({}, form({ ...report, reported_on: "2026-11-17" }))).toMatchObject({ fieldErrors: { reported_on: "reported_date_invalid" } });
    expect(calls.filter(([, m]) => m === "insert")).toEqual([]);
  });

  it("reports a problem in the session's room, audits it and opens its card", async () => {
    tableResults.repair_orders = [{ data: { id: RO, ro_number: "RO-2611-0007", updated_at: UPDATED }, error: null }];
    await expect(saveRepairOrder({}, form({ ...report, organization_id: OTHER_ROOM, returnTo: "/maintenance?tab=all&new=1" }))).rejects.toThrow("NEXT_REDIRECT");
    const insert = calls.find(([t, m]) => t === "repair_orders" && m === "insert")![2][0] as Record<string, unknown>;
    expect(insert).toMatchObject({ organization_id: ROOM, unit_type: "truck", truck_id: TRUCK, trailer_id: null, problem: "Air leak", urgency: "urgent", parts_cents: null });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "repair_order", entityId: RO, action: "create" }));
    expect(redirect).toHaveBeenCalledWith(`/maintenance?tab=all&id=${RO}`);
  });

  it("a unit of another room is the unit's error; a failed audit keeps the saved row", async () => {
    tableResults.repair_orders = [{ data: null, error: { code: "23503", message: "violates foreign key constraint" } }];
    expect(await saveRepairOrder({}, form(report))).toMatchObject({ fieldErrors: { unit: "unit_required" } });
    tableResults.repair_orders = [{ data: { id: RO, ro_number: "RO-2611-0007", updated_at: UPDATED }, error: null }];
    auditError = new ActionError("audit_failed");
    expect(await saveRepairOrder({}, form(report))).toMatchObject({ error: "audit_failed", saved: { id: RO, updatedAt: UPDATED } });
  });

  it("edits against the version the form saw: a newer one is stale_record; a cancelled one is closed", async () => {
    const edit = { ...report, unit: "", id: RO, updated_at: UPDATED, problem: "Air leak, left chamber" };
    tableResults.repair_order_list = [stored("reported", { updated_at: "2026-11-16T16:00:00+00:00" })];
    expect(await saveRepairOrder({}, form(edit))).toMatchObject({ error: "stale_record" });
    tableResults.repair_order_list = [stored("cancelled")];
    expect(await saveRepairOrder({}, form(edit))).toMatchObject({ error: "repair_closed" });
    tableResults.repair_order_list = [stored("scheduled")];
    tableResults.repair_orders = [{ data: [], error: null }];
    expect(await saveRepairOrder({}, form({ ...edit, scheduled_on: "2026-11-18" }))).toMatchObject({ error: "stale_record" });
    roomBound("repair_orders");
    expect(calls.some(([t, m, a]) => t === "repair_orders" && m === "eq" && a[0] === "updated_at" && a[1] === UPDATED)).toBe(true);
  });

  it("a scheduled one keeps its planned day; the change is audited with before and after", async () => {
    const edit = { ...report, unit: "", id: RO, updated_at: UPDATED, problem: "Air leak, left chamber" };
    tableResults.repair_order_list = [stored("scheduled")];
    expect(await saveRepairOrder({}, form(edit))).toMatchObject({ fieldErrors: { scheduled_on: "scheduled_date_required" } });
    tableResults.repair_order_list = [stored("scheduled")];
    tableResults.repair_orders = [{ data: [{ id: RO, updated_at: UPDATED }], error: null }];
    await expect(saveRepairOrder({}, form({ ...edit, scheduled_on: "2026-11-12", reported_on: "2026-11-10" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "update", payload: { ro_number: "RO-2611-0007", before: { problem: "Air leak" }, after: { problem: "Air leak, left chamber" } } }));
  });
});

describe("the state actions", () => {
  const ids = { id: RO, updated_at: UPDATED };

  it("each asks for maintenance edit first", async () => {
    assertError = new ActionError("forbidden");
    for (const a of [advanceRepairOrder, stepBackRepairOrder, cancelRepairOrder]) await expect(a({}, form(ids))).rejects.toMatchObject({ code: "forbidden" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("advance calls the function in the session's room; completing needs the form's date and costs first", async () => {
    tableResults.repair_order_list = [stored("scheduled")];
    expect(await advanceRepairOrder({}, form(ids))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("repair_order_advance", { p_org: ROOM, p_id: RO, p_expected_updated_at: UPDATED, p_completed_on: null, p_parts_cents: null, p_labor_cents: null });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "advance", payload: { ro_number: "RO-2611-0007", from: "scheduled" } }));
    rpc.mockReset();
    tableResults.repair_order_list = [stored("in_service")];
    expect(await advanceRepairOrder({}, form({ ...ids, parts: "" }))).toMatchObject({ fieldErrors: { completed_on: "completed_date_required", parts: "cost_required", labor: "cost_required" } });
    expect(rpc).not.toHaveBeenCalled();
    tableResults.repair_order_list = [stored("in_service")];
    expect(await advanceRepairOrder({}, form({ ...ids, completed_on: "2026-11-16", parts: "120.50", labor: "0" }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("repair_order_advance", expect.objectContaining({ p_completed_on: "2026-11-16", p_parts_cents: 12_050, p_labor_cents: 0 }));
  });

  it("ACC-5: completing reports the day's errors with the costs' in one pass, before any call", async () => {
    tableResults.repair_order_list = [stored("in_service")];
    expect(await advanceRepairOrder({}, form({ ...ids, completed_on: "2026-11-20", parts: "", labor: "abc" }))).toMatchObject({
      fieldErrors: { completed_on: "completed_date_in_future", parts: "cost_required", labor: "invalid_money" },
    });
    tableResults.repair_order_list = [stored("in_service")];
    expect(await advanceRepairOrder({}, form({ ...ids, completed_on: "2026-11-01", parts: "" }))).toMatchObject({
      fieldErrors: { completed_on: "completed_date_before_report", parts: "cost_required", labor: "cost_required" },
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("the database's codes land on their fields, or the form", async () => {
    tableResults.repair_order_list = [stored("in_service")];
    rpcResult = { data: null, error: { code: "P0001", message: "completed_date_before_report" } };
    expect(await advanceRepairOrder({}, form({ ...ids, completed_on: "2026-11-01", parts: "1", labor: "1" }))).toMatchObject({ fieldErrors: { completed_on: "completed_date_before_report" } });
    tableResults.repair_order_list = [stored("completed")];
    rpcResult = { data: null, error: { code: "P0001", message: "no_next_step" } };
    expect(await advanceRepairOrder({}, form(ids))).toMatchObject({ error: "repair_no_next_step" });
    tableResults.repair_order_list = [stored("reported")];
    rpcResult = { data: null, error: { code: "P0001", message: "scheduled_date_required" } };
    expect(await advanceRepairOrder({}, form(ids))).toMatchObject({ error: "scheduled_date_required" });
    tableResults.repair_order_list = [stored("scheduled")];
    rpcResult = { data: null, error: { code: "P0001", message: "note_required" } };
    expect(await stepBackRepairOrder({}, form({ ...ids, note: "" }))).toMatchObject({ fieldErrors: { note: "note_required" } });
    tableResults.repair_order_list = [stored("scheduled")];
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    expect(await cancelRepairOrder({}, form(ids))).toMatchObject({ error: "save_failed" });
  });

  it("step back and cancel pass the note, audit it, and say so when the audit fails", async () => {
    tableResults.repair_order_list = [stored("completed")];
    expect(await stepBackRepairOrder({}, form({ ...ids, note: " Wrong invoice " }))).toEqual({});
    expect(rpc).toHaveBeenCalledWith("repair_order_step_back", { p_org: ROOM, p_id: RO, p_expected_updated_at: UPDATED, p_note: "Wrong invoice" });
    tableResults.repair_order_list = [stored("reported")];
    auditError = new ActionError("audit_failed");
    expect(await cancelRepairOrder({}, form(ids))).toMatchObject({ error: "audit_failed" });
    expect(rpc).toHaveBeenLastCalledWith("repair_order_cancel", { p_org: ROOM, p_id: RO, p_expected_updated_at: UPDATED, p_note: null });
    roomBound("repair_order_list");
  });

  it("a repair order of another room (not in the session's room) is not_found before any call", async () => {
    tableResults.repair_order_list = [{ data: null, error: null }];
    expect(await advanceRepairOrder({}, form(ids))).toMatchObject({ error: "not_found" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
