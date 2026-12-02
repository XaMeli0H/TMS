// The status menu's action (Group 2, A2): one status written through the form's own update, behind the guard.
const ROOM = "11111111-1111-4111-8111-111111111111";
const TRUCK = "77777777-7777-4777-8777-777777777777";
const DRIVER = "44444444-4444-4444-8444-444444444444";
const UPDATED = "2026-11-10T12:00:00.123456+00:00";

type Call = { table: string; op: string; args: unknown[] };
const calls: Call[] = [];
const order: string[] = [];
let rows: Record<string, unknown[]> = {};
let updateResult: { data: unknown; error: null | { code: string; message: string } } = { data: [{ id: TRUCK, updated_at: "2026-11-10T12:05:00+00:00" }], error: null };
const audit = vi.fn();
const revalidate = vi.fn();

const queries: { table: string; eqs: string[]; many: boolean }[] = [];

function builder(table: string) {
  let op = "select";
  let many = false;
  let rowId: unknown = null;
  const q = { table, eqs: [] as string[], many: false };
  queries.push(q);
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "is", "order", "update", "maybeSingle"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "update") op = "update";
      if (m === "in") q.many = many = true;
      if (m === "eq") {
        q.eqs.push(String(a[0]));
        if (a[0] === "id") rowId = a[1];
      }
      calls.push({ table, op: m, args: a });
      return b;
    };
  }
  b.then = (ok: (r: unknown) => unknown) => {
    const list = rows[table] ?? [];
    const one = (rowId ? list.find((r) => (r as { id: string }).id === rowId) : list[0]) ?? null;
    return Promise.resolve(op === "update" ? updateResult : { data: many ? list : one, error: null }).then(ok);
  };
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidate(p) }));
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async (...a: unknown[]) => {
    order.push(`guard:${a.join(":")}`);
    return { userId: "u1", organization: { id: ROOM } };
  },
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    order.push("client");
    return { from: (t: string) => builder(t) };
  },
}));

import { ActionError } from "./action-error";
import { bulkStatusText } from "@/lib/masterdata/status-entities";
import { setRecordStatus, setStatusMany } from "./record-status";

beforeEach(() => {
  calls.length = 0;
  queries.length = 0;
  order.length = 0;
  audit.mockReset();
  revalidate.mockReset();
  rows = { trucks: [{ id: TRUCK, status: "active", updated_at: UPDATED }], drivers: [{ id: DRIVER, status: "active", terminated_on: null, updated_at: UPDATED }] };
  updateResult = { data: [{ id: TRUCK, updated_at: "2026-11-10T12:05:00+00:00" }], error: null };
});

describe("setRecordStatus", () => {
  it("writes only the status, audits the change and names the tab that now holds the row", async () => {
    const r = await setRecordStatus("trucks", ROOM, TRUCK, "inactive", UPDATED);
    expect(r).toEqual({ ok: true, moved: { to: "inactive" } });
    const upd = calls.find((c) => c.op === "update");
    expect(upd?.args[0]).toEqual({ status: "inactive" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ROOM, entityType: "truck", entityId: TRUCK, action: "update", payload: { changes: { status: { from: "active", to: "inactive" } } } }));
    expect(revalidate).toHaveBeenCalledWith("/trucks");
  });

  it("a wrong updated_at is stale_record and nothing is written", async () => {
    const r = await setRecordStatus("trucks", ROOM, TRUCK, "inactive", "2026-01-01T00:00:00+00:00");
    expect(r).toEqual({ ok: false, error: "stale_record" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });

  it("an unknown status is refused before any read", async () => {
    const r = await setRecordStatus("trucks", ROOM, TRUCK, "bogus", UPDATED);
    expect(r).toEqual({ ok: false, error: "invalid_input" });
    expect(calls).toEqual([]);
  });

  it("the guard runs before any read", async () => {
    await setRecordStatus("trucks", ROOM, TRUCK, "inactive", UPDATED);
    expect(order[0]).toBe("guard:trucks:edit");
    expect(order.indexOf("guard:trucks:edit")).toBeLessThan(order.indexOf("client"));
  });

  it("an entity that is not a status list throws invalid_input, before the guard", async () => {
    await expect(setRecordStatus("places" as never, ROOM, TRUCK, "inactive", UPDATED)).rejects.toEqual(new ActionError("invalid_input"));
    expect(order).toEqual([]);
  });

  it("another room's tab is refused as room_changed", async () => {
    await expect(setRecordStatus("trucks", "22222222-2222-4222-8222-222222222222", TRUCK, "inactive", UPDATED)).rejects.toEqual(new ActionError("room_changed"));
    expect(calls).toEqual([]);
  });

  it("a driver without a termination date cannot be set to Terminated (the form's rule), and nothing is written", async () => {
    const r = await setRecordStatus("drivers", ROOM, DRIVER, "terminated", UPDATED);
    expect(r).toEqual({ ok: false, error: "terminated_on_required" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
    const read = calls.filter((c) => c.table === "drivers" && c.op === "eq").map((c) => c.args[0]);
    expect(read).toContain("organization_id");
  });

  it("a database refusal comes back as the code the form shows", async () => {
    updateResult = { data: null, error: { code: "23514", message: 'new row violates check constraint "drivers_terminated_on_required"' } };
    rows.drivers = [{ id: DRIVER, status: "active", terminated_on: "2026-11-01", updated_at: UPDATED }];
    const r = await setRecordStatus("drivers", ROOM, DRIVER, "terminated", UPDATED);
    expect(r).toEqual({ ok: false, error: "invalid" });
  });
});

describe("setStatusMany", () => {
  const T2 = "88888888-8888-4888-8888-888888888888";
  const T3 = "99999999-9999-4999-8999-999999999999";
  const label = { unit_number: "038" };

  it("changes the live unit, skips another room's (not found) and an archived one, and reads only its own room", async () => {
    rows = {
      trucks: [
        { id: TRUCK, status: "active", updated_at: UPDATED, archived_at: null, ...label },
        { id: T2, status: "active", updated_at: UPDATED, archived_at: "2026-11-01T00:00:00+00:00", unit_number: "040" },
      ],
    };
    const r = await setStatusMany("trucks", ROOM, [TRUCK, T2, T3, TRUCK], "inactive");
    expect(r.changed).toBe(1);
    expect(r.skipped).toEqual([
      { id: T2, label: "Truck 040", reason: "archived" },
      { id: T3, label: T3, reason: "not found" },
    ]);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q.eqs).toContain("organization_id");
    expect(revalidate).toHaveBeenCalledWith("/trucks");
  });

  it("a unit already in that status is neither changed nor skipped", async () => {
    rows = { trucks: [{ id: TRUCK, status: "inactive", updated_at: UPDATED, archived_at: null, ...label }] };
    const r = await setStatusMany("trucks", ROOM, [TRUCK], "inactive");
    expect(r).toEqual({ changed: 0, skipped: [] });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("more than 500 ids are refused before any read", async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await expect(setStatusMany("trucks", ROOM, ids, "inactive")).rejects.toEqual(new ActionError("invalid_input"));
    expect(calls).toEqual([]);
  });

  it("guards first, and an unknown status or id is invalid_input", async () => {
    await expect(setStatusMany("trucks", ROOM, ["nope"], "inactive")).rejects.toEqual(new ActionError("invalid_input"));
    await expect(setStatusMany("trucks", ROOM, [TRUCK], "bogus")).rejects.toEqual(new ActionError("invalid_input"));
    expect(order[0]).toBe("guard:trucks:edit");
    expect(calls).toEqual([]);
  });
});

describe("bulkStatusText", () => {
  const noun: [string, string] = ["truck", "trucks"];
  it("names the count, the status and what was not changed", () => {
    expect(bulkStatusText(noun, "Inactive", { changed: 5, skipped: [] })).toBe("5 trucks set to Inactive");
    expect(bulkStatusText(noun, "Inactive", { changed: 1, skipped: [] })).toBe("1 truck set to Inactive");
    expect(bulkStatusText(noun, "Inactive", { changed: 4, skipped: [{ id: "x", label: "Truck 038", reason: "on load 1234" }] })).toBe(
      "4 trucks set to Inactive. Not changed: Truck 038 (on load 1234)",
    );
  });
});
