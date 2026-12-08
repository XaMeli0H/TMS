// The equipment actions against a mocked Supabase client: the room comes from
// the session, never the form; the functions' stable codes become form errors
// or ActionErrors; a failed read never escapes as a plain Error.
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const DRIVER = "33333333-3333-4333-8333-333333333333";
const TRUCK = "44444444-4444-4444-8444-444444444444";
const ROW = "55555555-5555-4555-8555-555555555555";

type Result = { data: unknown; error: { code?: string; message: string } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: ROW, error: null };
const rpc = vi.fn();
const eqCalls: [string, unknown][] = [];
const audit = vi.fn();
const redirect = vi.fn((href: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { href });
});

/** A query builder: every method chains; awaiting it gives the next queued result of its table. */
function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "order", "limit", "range"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") eqCalls.push([a[0] as string, a[1]]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => redirect(href) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: async () => ({ userId: "u1", organization: { id: ROOM } }) }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { revalidatePath } from "next/cache";
import { assignEquipment, releaseEquipment } from "./equipment";

const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ driver_id: DRIVER, asset_type: "truck", asset_id: TRUCK, returnTo: "/drivers?tab=all&id=x&assign=truck", organization_id: OTHER_ROOM, room_id: ROOM, ...extra })) f.set(k, v);
  return f;
};

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: ROW, error: null };
  rpc.mockClear();
  audit.mockClear();
  redirect.mockClear();
  eqCalls.length = 0;
});

describe("assignEquipment", () => {
  it("calls assign_equipment with the session's room (not a posted one), audits, and closes the dialog", async () => {
    tableResults.equipment_assignments = [{ data: null, error: null }, { data: { driver_id: "d-old" }, error: null }];
    tableResults.trucks = [{ data: { unit_number: "1041" }, error: null }];
    await expect(assignEquipment({}, form({ take_over: "on" }))).rejects.toMatchObject({ href: "/drivers?tab=all&id=" + DRIVER });
    expect(rpc).toHaveBeenCalledWith("assign_equipment", {
      p_organization_id: ROOM,
      p_driver_id: DRIVER,
      p_asset_type: "truck",
      p_asset_id: TRUCK,
      p_take_over: true,
      p_note: null,
      p_seat: "primary",
    });
    expect(eqCalls.filter(([c]) => c === "organization_id").every(([, v]) => v === ROOM)).toBe(true);
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "driver",
      entityId: DRIVER,
      action: "equipment_assigned",
      payload: { asset_type: "truck", asset_id: TRUCK, unit_number: "1041", took_over_from: "d-old", seat: "primary" },
    });
  });

  it("sends the co seat for a truck and reads the holder of that seat only", async () => {
    tableResults.equipment_assignments = [{ data: null, error: null }, { data: null, error: null }];
    tableResults.trucks = [{ data: { unit_number: "1041" }, error: null }];
    await expect(assignEquipment({}, form({ seat: "co" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledWith("assign_equipment", expect.objectContaining({ p_seat: "co" }));
    expect(eqCalls.filter(([c, v]) => c === "seat" && v === "co")).toHaveLength(2);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ seat: "co" }) }));
  });

  it("defaults to the primary seat", async () => {
    await expect(assignEquipment({}, form())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenLastCalledWith("assign_equipment", expect.objectContaining({ p_seat: "primary" }));
  });

  it("refuses a trailer (it hooks to a truck now) before any read or call, keeping the values", async () => {
    const res = await assignEquipment({}, form({ asset_type: "trailer", seat: "co" }));
    expect(res).toMatchObject({ error: "trailer_hooks_to_truck", values: { asset_type: "trailer" } });
    expect(rpc).not.toHaveBeenCalled();
    expect(eqCalls).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("an unchanged re-assign (the driver already holds the unit) is not audited", async () => {
    tableResults.equipment_assignments = [{ data: { id: ROW }, error: null }, { data: { driver_id: DRIVER }, error: null }];
    await expect(assignEquipment({}, form())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(audit).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "P0001", message: "asset_taken" }, "asset_taken"],
    [{ code: "23505", message: 'duplicate key value violates unique constraint "equipment_assignments_truck_open_key"' }, "asset_taken"],
    [{ code: "P0001", message: "driver_inactive" }, "driver_inactive"],
    [{ code: "23P01", message: 'conflicting key value violates exclusion constraint "equipment_assignments_truck_period_excl"' }, "asset_taken"],
    [{ code: "23P01", message: 'conflicting key value violates exclusion constraint "equipment_assignments_driver_type_period_excl"' }, "assignment_conflict"],
    [{ code: "P0001", message: "asset_archived" }, "asset_archived"],
    [{ code: "P0001", message: "seat_primary_required" }, "seat_primary_required"],
    [{ code: "P0001", message: "not_found" }, "not_found"],
    [{ code: "42501", message: "forbidden" }, "forbidden"],
    [{ code: "XX000", message: "relation secret_table is broken" }, "save_failed"],
  ])("maps %o to the form error %s and keeps the posted values", async (error, code) => {
    rpcResult = { data: null, error };
    const res = await assignEquipment({}, form({ note: "Swap" }));
    expect(res.error).toBe(code);
    expect(res.values).toMatchObject({ asset_id: TRUCK, note: "Swap" });
    expect(audit).not.toHaveBeenCalled();
  });

  // A refusal about the data (taken, archived, gone meanwhile) means the page under the dialog is
  // stale: refresh it, so the error comes with the current state. A refused user or a broken call does not.
  it.each([
    [{ code: "P0001", message: "asset_taken" }, true],
    [{ code: "P0001", message: "not_found" }, true],
    [{ code: "P0001", message: "asset_archived" }, true],
    [{ code: "P0001", message: "driver_inactive" }, true],
    [{ code: "P0001", message: "seat_primary_required" }, true],
    [{ code: "42501", message: "forbidden" }, false],
    [{ code: "XX000", message: "boom" }, false],
  ])("refreshes the pages after %o: %s", async (error, fresh) => {
    vi.mocked(revalidatePath).mockClear();
    rpcResult = { data: null, error };
    await assignEquipment({}, form());
    expect(vi.mocked(revalidatePath).mock.calls.length > 0).toBe(fresh);
  });

  it("a failed read before the call ends as save_failed with the values, not a thrown Error", async () => {
    tableResults.equipment_assignments = [{ data: null, error: { code: "08006", message: "connection lost" } }];
    const res = await assignEquipment({}, form());
    expect(res).toMatchObject({ error: "save_failed", values: { asset_id: TRUCK } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a form without a unit before any read", async () => {
    const res = await assignEquipment({}, form({ asset_id: "" }));
    expect(res.fieldErrors).toEqual({ asset_id: "required" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("releaseEquipment", () => {
  it("releases in the session's room and audits on the driver", async () => {
    tableResults.equipment_assignments = [{ data: { driver_id: DRIVER, asset_type: "truck", truck_id: TRUCK, trailer_id: null }, error: null }];
    tableResults.trucks = [{ data: { unit_number: "1041" }, error: null }];
    rpcResult = { data: null, error: null };
    await releaseEquipment(ROOM, ROW);
    expect(rpc).toHaveBeenCalledWith("release_equipment", { p_organization_id: ROOM, p_assignment_id: ROW });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityId: DRIVER, action: "equipment_released" }));
  });

  it("an already closed or foreign row is not_found; a failed read is save_failed; both as ActionError", async () => {
    tableResults.equipment_assignments = [{ data: null, error: null }];
    await expect(releaseEquipment(ROOM, ROW)).rejects.toEqual(new ActionError("not_found"));
    tableResults.equipment_assignments = [{ data: null, error: { code: "08006", message: "connection lost" } }];
    const e = await releaseEquipment(ROOM, ROW).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ActionError);
    expect((e as ActionError).code).toBe("save_failed");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a race lost to another release maps to not_found", async () => {
    tableResults.equipment_assignments = [{ data: { driver_id: DRIVER, asset_type: "truck", truck_id: TRUCK, trailer_id: null }, error: null }];
    rpcResult = { data: null, error: { code: "P0001", message: "not_found" } };
    const e = await releaseEquipment(ROOM, ROW).catch((x: unknown) => x);
    expect((e as ActionError).code).toBe("not_found");
  });
});
