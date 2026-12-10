// The trailer hook actions against a mocked Supabase client: the guard runs
// before the form is read, the room comes from the session, the function's
// stable codes become form errors, and the audit is written on success only.
import { ActionError } from "./action-error";

const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";
const DRIVER = "33333333-3333-4333-8333-333333333333";
const TRUCK = "44444444-4444-4444-8444-444444444444";
const TRAILER = "55555555-5555-4555-8555-555555555555";
const HOOK = "66666666-6666-4666-8666-666666666666";
const OTHER_TRUCK = "77777777-7777-4777-8777-777777777777";
const OLD_TRAILER = "99999999-9999-4999-8999-999999999999";
const orgFilters = () => eqCalls.filter(([c]) => c === "organization_id").map(([, v]) => v);

type Result = { data: unknown; error: { code?: string; message: string } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: HOOK, error: null };
const rpc = vi.fn();
const from = vi.fn();
const eqCalls: [string, unknown][] = [];
const audit = vi.fn();
const revalidatePath = vi.fn();
const assertModule = vi.fn();
const redirect = vi.fn((href: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { href });
});

function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "order", "limit"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") eqCalls.push([a[0] as string, a[1]]);
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => redirect(href) }));
vi.mock("@/lib/auth/guards", () => ({ assertModule: (...a: unknown[]) => assertModule(...a) }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      from(t);
      return builder(t);
    },
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { hookTrailer, hookTrailerToDriver, unhookTrailer } from "./trailer-hooks";

/** A saved form redirects (Next's redirect throws): the href it went to. */
async function saved(p: Promise<unknown>): Promise<string> {
  await expect(p).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
  return redirect.mock.calls.at(-1)![0];
}

const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ truck_id: TRUCK, trailer_id: TRAILER, organization_id: OTHER_ROOM, room_id: ROOM, ...extra })) f.set(k, v);
  return f;
};
const driverForm = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ driver_id: DRIVER, trailer_id: TRAILER, room_id: ROOM, ...extra })) f.set(k, v);
  return f;
};

beforeEach(() => {
  tableResults = {};
  rpcResult = { data: HOOK, error: null };
  for (const m of [rpc, from, audit, revalidatePath, assertModule, redirect]) m.mockClear();
  assertModule.mockImplementation(async () => ({ userId: "u1", organization: { id: ROOM } }));
  eqCalls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("hookTrailer", () => {
  it("calls hook_trailer with the session's room, audits the unit, the truck it was taken from and the trailer that came off, and revalidates", async () => {
    // The trailer's open hook (on another truck), then the truck's open hook (with another trailer).
    tableResults.truck_trailer_hooks = [
      { data: { id: "old-hook", truck_id: OTHER_TRUCK }, error: null },
      { data: { trailer_id: OLD_TRAILER }, error: null },
    ];
    tableResults.trailers = [{ data: { unit_number: "T-12" }, error: null }, { data: { unit_number: "T-07" }, error: null }];
    tableResults.trucks = [{ data: { unit_number: "1031" }, error: null }];
    // Without a posted page, back to the Fleet board.
    expect(await saved(hookTrailer({}, form({ take_over: "on", note: "  Swap  " })))).toBe("/fleet");
    expect(assertModule).toHaveBeenCalledWith("trucks", "edit");
    expect(rpc).toHaveBeenCalledWith("hook_trailer", { p_organization_id: ROOM, p_truck_id: TRUCK, p_trailer_id: TRAILER, p_take_over: true, p_note: "Swap", p_seen: false, p_seen_trailer_truck: null, p_seen_truck_trailer: null });
    // The trailer's and the truck's open hooks (before the call) and the three units (after it), all in the session's room.
    expect(eqCalls).toEqual(expect.arrayContaining([["trailer_id", TRAILER], ["truck_id", TRUCK], ["id", TRAILER], ["id", OTHER_TRUCK], ["id", OLD_TRAILER]]));
    expect(orgFilters()).toEqual([ROOM, ROOM, ROOM, ROOM, ROOM]);
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "truck",
      entityId: TRUCK,
      action: "trailer_hooked",
      payload: {
        truck_id: TRUCK,
        trailer_id: TRAILER,
        trailer_unit: "T-12",
        took_over_from_truck_id: OTHER_TRUCK,
        took_over_from_truck_unit: "1031",
        replaced_trailer_id: OLD_TRAILER,
        replaced_trailer_unit: "T-07",
      },
    });
    expect(revalidatePath.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(["/fleet", "/trucks", "/trailers"]));
  });

  it("does not audit a trailer that was already on this truck (the function changes nothing)", async () => {
    tableResults.truck_trailer_hooks = [{ data: { id: HOOK, truck_id: TRUCK }, error: null }];
    rpcResult = { data: HOOK, error: null };
    await saved(hookTrailer({}, form()));
    expect(rpc).toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("records no take-over when the trailer was free, even with the box ticked", async () => {
    tableResults.trailers = [{ data: { unit_number: "T-12" }, error: null }];
    await saved(hookTrailer({}, form({ take_over: "on" })));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ payload: { truck_id: TRUCK, trailer_id: TRAILER, trailer_unit: "T-12", took_over_from_truck_id: null, took_over_from_truck_unit: null, replaced_trailer_id: null, replaced_trailer_unit: null } }));
  });

  it("a failed hook read before the call is save_failed, with no call and no audit", async () => {
    tableResults.truck_trailer_hooks = [{ data: null, error: { code: "08006", message: "lost" } }];
    const res = await hookTrailer({}, form());
    expect(res.error).toBe("save_failed");
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("a failed unit read after the call still writes the audit, without the unit", async () => {
    tableResults.trailers = [{ data: null, error: { code: "08006", message: "lost" } }];
    await saved(hookTrailer({}, form()));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ trailer_unit: null }) }));
  });

  it("sends take_over false and a null note by default", async () => {
    await saved(hookTrailer({}, form()));
    expect(rpc).toHaveBeenCalledWith("hook_trailer", expect.objectContaining({ p_take_over: false, p_note: null }));
  });

  it("goes back to the posted page with the dialog closed, and stays in the form on an error", async () => {
    expect(await saved(hookTrailer({}, form({ returnTo: "/trucks?tab=all&id=t1&hook=trailer" })))).toBe("/trucks?tab=all&id=t1");
    expect(await saved(hookTrailer({}, form({ returnTo: "https://evil.example/x" })))).toBe("/fleet");
    redirect.mockClear();
    rpcResult = { data: null, error: { code: "P0001", message: "trailer_taken" } };
    expect((await hookTrailer({}, form())).error).toBe("trailer_taken");
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "42501", message: "forbidden" }, "forbidden"],
    [{ code: "P0002", message: "not found" }, "not_found"],
    // A bare raise (P0001), as release_equipment does.
    [{ code: "P0001", message: "not_found" }, "not_found"],
    [{ code: "P0001", message: "already_closed" }, "not_found"],
    [{ code: "P0001", message: "trailer_taken" }, "trailer_taken"],
    [{ code: "P0001", message: "asset_archived" }, "asset_archived"],
    // The open-hook index, if a race ever gets past the function's locks.
    [{ code: "23505", message: 'duplicate key value violates unique constraint "truck_trailer_hooks_trailer_open_key"' }, "trailer_taken"],
    // The truck got another trailer meanwhile: check again, not a bare save_failed.
    [{ code: "23505", message: 'duplicate key value violates unique constraint "truck_trailer_hooks_truck_open_key"' }, "hook_changed"],
    // The function's own input checks (a missing id, a note over its limit), if the action's ever miss one.
    [{ code: "22023", message: "invalid_input" }, "invalid_input"],
    [{ code: "XX000", message: "relation secret_table is broken" }, "save_failed"],
  ])("maps %o to the form error %s, keeps the values and does not audit", async (error, code) => {
    rpcResult = { data: null, error };
    const res = await hookTrailer({}, form({ note: "Swap" }));
    expect(res.error).toBe(code);
    expect(res.values).toMatchObject({ truck_id: TRUCK, trailer_id: TRAILER, note: "Swap" });
    expect(audit).not.toHaveBeenCalled();
  });

  // A refusal about the data (hooked, archived, gone meanwhile) means the page under the dialog is
  // stale: refresh it, so the error comes with the current state. A refused user or a broken call does not.
  it.each([
    [{ code: "P0002", message: "not found" }, true],
    [{ code: "P0001", message: "trailer_taken" }, true],
    [{ code: "P0001", message: "asset_archived" }, true],
    [{ code: "42501", message: "forbidden" }, false],
    [{ code: "22023", message: "invalid_input" }, false],
    [{ code: "XX000", message: "boom" }, false],
  ])("refreshes the pages after %o: %s", async (error, fresh) => {
    rpcResult = { data: null, error };
    await hookTrailer({}, form());
    expect(revalidatePath.mock.calls.length > 0).toBe(fresh);
  });

  it("a written hook with a failed audit says audit_failed", async () => {
    audit.mockRejectedValueOnce(new ActionError("audit_failed"));
    const res = await hookTrailer({}, form());
    expect(res.error).toBe("audit_failed");
  });

  it("refuses a bad uuid and a note over 500 characters before any call", async () => {
    expect((await hookTrailer({}, form({ truck_id: "nope" }))).error).toBe("invalid_input");
    expect((await hookTrailer({}, form({ trailer_id: "" }))).error).toBe("invalid_input");
    expect((await hookTrailer({}, form({ note: "x".repeat(501) }))).error).toBe("invalid_input");
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("refuses a form opened in another room", async () => {
    const res = await hookTrailer({}, form({ room_id: OTHER_ROOM }));
    expect(res.error).toBe("room_changed");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("runs the guard before the form is read: a refused guard touches nothing", async () => {
    assertModule.mockRejectedValueOnce(new ActionError("forbidden"));
    const get = vi.fn();
    const fd = { get, getAll: get, entries: get, has: get } as unknown as FormData;
    await expect(hookTrailer({}, fd)).rejects.toEqual(new ActionError("forbidden"));
    expect(get).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("unhookTrailer", () => {
  const f = (extra: Record<string, string> = {}) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ hook_id: HOOK, room_id: ROOM, ...extra })) fd.set(k, v);
    return fd;
  };

  it("ends the hook in the session's room and audits", async () => {
    tableResults.truck_trailer_hooks = [{ data: { truck_id: TRUCK, trailer_id: TRAILER }, error: null }];
    tableResults.trailers = [{ data: { unit_number: "T-12" }, error: null }];
    rpcResult = { data: null, error: null };
    expect(await saved(unhookTrailer({}, f({ returnTo: "/trailers?id=r1&hook=truck" })))).toBe("/trailers?id=r1");
    expect(rpc).toHaveBeenCalledWith("unhook_trailer", { p_organization_id: ROOM, p_hook_id: HOOK });
    // The hook read and the unit read, both in the session's room.
    expect(orgFilters()).toEqual([ROOM, ROOM]);
    expect(audit).toHaveBeenCalledWith({
      organizationId: ROOM,
      entityType: "truck",
      entityId: TRUCK,
      action: "trailer_unhooked",
      payload: { truck_id: TRUCK, trailer_id: TRAILER, trailer_unit: "T-12", hook_id: HOOK },
    });
  });

  it("a missing or closed hook is not_found with no rpc, and refreshes the stale page", async () => {
    const res = await unhookTrailer({}, f());
    expect(res.error).toBe("not_found");
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalled();
  });

  it.each([
    [{ code: "P0001", message: "already_closed" }, true],
    [{ code: "42501", message: "forbidden" }, false],
    [{ code: "XX000", message: "boom" }, false],
  ])("refreshes the pages after %o: %s", async (error, fresh) => {
    tableResults.truck_trailer_hooks = [{ data: { truck_id: TRUCK, trailer_id: TRAILER }, error: null }];
    rpcResult = { data: null, error };
    await unhookTrailer({}, f());
    expect(revalidatePath.mock.calls.length > 0).toBe(fresh);
  });

  it.each([
    [{ code: "42501", message: "forbidden" }, "forbidden"],
    [{ code: "P0002", message: "not found" }, "not_found"],
    // Pressed twice at once: the second call finds the hook already ended.
    [{ code: "P0001", message: "not_found" }, "not_found"],
    [{ code: "P0001", message: "already_closed" }, "not_found"],
    [{ code: "XX000", message: "boom" }, "save_failed"],
  ])("maps %o to %s without audit", async (error, code) => {
    tableResults.truck_trailer_hooks = [{ data: { truck_id: TRUCK, trailer_id: TRAILER }, error: null }];
    rpcResult = { data: null, error };
    expect((await unhookTrailer({}, f())).error).toBe(code);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a failed read is save_failed; a bad uuid is invalid_input", async () => {
    tableResults.truck_trailer_hooks = [{ data: null, error: { code: "08006", message: "lost" } }];
    expect((await unhookTrailer({}, f())).error).toBe("save_failed");
    expect((await unhookTrailer({}, f({ hook_id: "x" }))).error).toBe("invalid_input");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("guard first", async () => {
    assertModule.mockRejectedValueOnce(new ActionError("forbidden"));
    const get = vi.fn();
    await expect(unhookTrailer({}, { get } as unknown as FormData)).rejects.toEqual(new ActionError("forbidden"));
    expect(get).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });
});

describe("hookTrailerToDriver", () => {
  it("hooks the trailer to the driver's open truck in either seat, reading in the session's room", async () => {
    tableResults.equipment_assignments = [{ data: { truck_id: TRUCK }, error: null }];
    expect(await saved(hookTrailerToDriver({}, driverForm({ take_over: "on", returnTo: "/trailers?id=r1&assign=driver" })))).toBe("/trailers?id=r1");
    expect(assertModule).toHaveBeenCalledWith("trucks", "edit");
    expect(eqCalls).toEqual(expect.arrayContaining([["driver_id", DRIVER], ["asset_type", "truck"]]));
    // A co-driver rides the truck too: one open truck row per driver, in either seat (0005).
    expect(eqCalls.map(([c]) => c)).not.toContain("seat");
    // The driver's truck, the trailer's and the truck's open hooks, and the trailer's unit.
    expect(orgFilters()).toEqual([ROOM, ROOM, ROOM, ROOM]);
    expect(rpc).toHaveBeenCalledWith("hook_trailer", { p_organization_id: ROOM, p_truck_id: TRUCK, p_trailer_id: TRAILER, p_take_over: true, p_note: null, p_seen: false, p_seen_trailer_truck: null, p_seen_truck_trailer: null });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "trailer_hooked", entityId: TRUCK, payload: { truck_id: TRUCK, trailer_id: TRAILER, trailer_unit: null, took_over_from_truck_id: null, took_over_from_truck_unit: null, replaced_trailer_id: null, replaced_trailer_unit: null } }),
    );
  });

  it("a driver with no truck is driver_has_no_truck, with no rpc and no audit", async () => {
    tableResults.equipment_assignments = [{ data: null, error: null }];
    const res = await hookTrailerToDriver({}, driverForm());
    expect(res.error).toBe("driver_has_no_truck");
    expect(rpc).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    // The dialog listed the driver with a truck: the page is stale.
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("a failed read is save_failed", async () => {
    tableResults.equipment_assignments = [{ data: null, error: { code: "08006", message: "lost" } }];
    expect((await hookTrailerToDriver({}, driverForm())).error).toBe("save_failed");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("maps the function's errors like hookTrailer", async () => {
    tableResults.equipment_assignments = [{ data: { truck_id: TRUCK }, error: null }];
    rpcResult = { data: null, error: { code: "P0001", message: "trailer_taken" } };
    expect((await hookTrailerToDriver({}, driverForm())).error).toBe("trailer_taken");
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses bad uuids and a long note before any read", async () => {
    expect((await hookTrailerToDriver({}, driverForm({ driver_id: "x" }))).error).toBe("invalid_input");
    expect((await hookTrailerToDriver({}, driverForm({ note: "x".repeat(501) }))).error).toBe("invalid_input");
    expect(from).not.toHaveBeenCalled();
  });

  it("guard first", async () => {
    assertModule.mockRejectedValueOnce(new ActionError("forbidden"));
    const get = vi.fn();
    await expect(hookTrailerToDriver({}, { get } as unknown as FormData)).rejects.toEqual(new ActionError("forbidden"));
    expect(get).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });
});

describe("what the dialog showed (0057)", () => {
  it("passes the seen trailer truck and truck trailer to hook_trailer; empty is none", async () => {
    await saved(hookTrailer({}, form({ seen: "1", seen_trailer_truck: OTHER_TRUCK, seen_truck_trailer: "" })));
    expect(rpc).toHaveBeenCalledWith("hook_trailer", expect.objectContaining({ p_seen: true, p_seen_trailer_truck: OTHER_TRUCK, p_seen_truck_trailer: null }));
  });

  it("without seen sends p_seen false and no seen ids (the database does not check)", async () => {
    await saved(hookTrailer({}, form({ seen_trailer_truck: OTHER_TRUCK })));
    expect(rpc).toHaveBeenCalledWith("hook_trailer", expect.objectContaining({ p_seen: false, p_seen_trailer_truck: null, p_seen_truck_trailer: null }));
  });

  it("a malformed seen id is invalid_input, with no call", async () => {
    const res = await hookTrailer({}, form({ seen: "1", seen_trailer_truck: "x" }));
    expect(res.error).toBe("invalid_input");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("hook_changed from the database is a form error that refreshes the page, with no audit", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "hook_changed" } };
    const res = await hookTrailer({}, form({ seen: "1" }));
    expect(res.error).toBe("hook_changed");
    expect(audit).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/fleet");
  });

  it("a driver now on another truck than the dialog showed is hook_changed, with no call", async () => {
    tableResults.equipment_assignments = [{ data: { truck_id: OTHER_TRUCK }, error: null }];
    const res = await hookTrailerToDriver({}, driverForm({ seen: "1", seen_truck: TRUCK }));
    expect(res.error).toBe("hook_changed");
    expect(rpc).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("the driver's truck as shown: hooks with the seen values", async () => {
    tableResults.equipment_assignments = [{ data: { truck_id: TRUCK }, error: null }];
    await saved(hookTrailerToDriver({}, driverForm({ seen: "1", seen_truck: TRUCK, seen_truck_trailer: HOOK })));
    expect(rpc).toHaveBeenCalledWith("hook_trailer", expect.objectContaining({ p_truck_id: TRUCK, p_seen: true, p_seen_trailer_truck: null, p_seen_truck_trailer: HOOK }));
  });
});
