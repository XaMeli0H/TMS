// The load actions against a mocked Supabase client (fix round 1): the room is
// the session's; a crew problem during an advance, step back, cancel or billing
// change is a form error (those dialogs have no crew fields, F3); the zone of an
// entered local time is the current stop's, read by the server (F4); malformed
// ids are invalid_input before any call.
const ROOM = "11111111-1111-4111-8111-111111111111";
const LOAD = "55555555-5555-4555-8555-555555555555";
const DRIVER = "33333333-3333-4333-8333-333333333333";
const UPDATED = "2026-11-16T15:00:00.123456+00:00";

type Result = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };
let tableResults: Record<string, Result[]> = {};
let rpcResult: Result = { data: "en_route_to_shipper", error: null };
const rpc = vi.fn();
const eqCalls: [string, unknown][] = [];
const updates: { table: string; patch: Record<string, unknown> }[] = [];
const afterCalls: (() => unknown)[] = [];
const fillAfter = vi.fn();
vi.mock("next/server", () => ({ after: (fn: () => unknown) => afterCalls.push(fn) }));
vi.mock("@/lib/telematics/actual-after-delivery", () => ({ fillActualMilesAfterDelivery: (org: string, id: string) => fillAfter(org, id) }));
const audit = vi.fn();
const redirect = vi.fn((href: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { href });
});

function builder(table: string) {
  const result = () => (tableResults[table]?.shift() ?? { data: null, error: null }) as Result;
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "maybeSingle", "order", "limit", "range", "update"]) {
    b[m] = (...a: unknown[]) => {
      if (m === "eq") eqCalls.push([a[0] as string, a[1]]);
      if (m === "update") updates.push({ table, patch: a[0] as Record<string, unknown> });
      return b;
    };
  }
  b.then = (ok: (r: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad);
  return b;
}

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidatePath(p) }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => redirect(href) }));
let enabledModules = ["loads", "accounting"];
let accountingEdit = true;
vi.mock("@/lib/auth/guards", () => ({
  assertModule: async () => ({ userId: "u1", isPlatformAdmin: false, organization: { id: ROOM, enabled_modules: enabledModules }, member: { id: "m1" }, timezone: "America/Chicago" }),
}));
vi.mock("@/lib/auth/module-access", () => ({ hasModuleAccess: (_s: unknown, module: string) => module !== "accounting" || accountingEdit }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (e: unknown) => audit(e) }));
vi.mock("@/lib/loads/queries", () => ({
  getLoadFormOptions: async () => ({ drivers: [{ id: DRIVER, name: "A B", driver_number: "1", truck_id: null, trailer_id: null }], trucks: [], trailers: [], members: [] }),
  getPlacesById: async () => [],
}));
const tripSync = vi.fn();
let tripNotice: string | undefined;
vi.mock("@/lib/trips/recalc", async (original) => ({
  ...(await original<typeof import("@/lib/trips/recalc")>()),
  syncTripCrew: async (...a: unknown[]) => {
    tripSync(...a);
    return tripNotice;
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      rpc(name, args);
      return rpcResult;
    },
  }),
}));

import { advanceLoad, assignLoad, cancelLoad, setActualMiles, setLoadBillingStatus, stepBackLoad } from "./loads";

const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ id: LOAD, updated_at: UPDATED, returnTo: "/loads?id=" + LOAD + "&status=1", room_id: ROOM, ...extra })) f.set(k, v);
  return f;
};
/** The load_list row the status actions read first. */
const current = (tz: string | null = "America/Denver") => ({
  data: { id: LOAD, status: "assigned", billing_status: "not_ready", driver_id: DRIVER, truck_id: "t", delivered_at: null, updated_at: UPDATED, current_stop_tz: tz },
  error: null,
});

beforeEach(() => {
  enabledModules = ["loads", "accounting"];
  accountingEdit = true;
  tableResults = {};
  rpcResult = { data: "en_route_to_shipper", error: null };
  rpc.mockClear();
  audit.mockClear();
  redirect.mockClear();
  revalidatePath.mockClear();
  eqCalls.length = 0;
  updates.length = 0;
  afterCalls.length = 0;
  fillAfter.mockClear();
});

describe("advanceLoad", () => {
  it("F3: a terminated driver or archived unit is a form error, not a field the dialog does not have", async () => {
    for (const [message, details] of [["driver_inactive", "driver_id"], ["asset_archived", "truck_id"], ["asset_archived", "trailer_id"], ["invalid_choice", "driver_id"]]) {
      tableResults.load_list = [current()];
      rpcResult = { data: null, error: { code: "P0001", message, details } };
      const res = await advanceLoad({}, form());
      expect(res).toMatchObject({ error: message });
      expect(res.fieldErrors).toBeUndefined();
    }
  });

  it("time codes stay on at_local, time_too_old included", async () => {
    for (const message of ["time_in_future", "time_before_previous", "time_too_old"]) {
      tableResults.load_list = [current()];
      rpcResult = { data: null, error: { code: "P0001", message } };
      expect(await advanceLoad({}, form({ at_local: "2026-11-16T08:00" }))).toMatchObject({ fieldErrors: { at_local: message } });
    }
  });

  it("A1-1: time_before_previous carries the limit the database names (at_limit), only when it is an instant", async () => {
    tableResults.load_list = [current()];
    rpcResult = { data: null, error: { code: "P0001", message: "time_before_previous", details: "2026-11-14T21:32:10.250Z" } };
    const res = await advanceLoad({}, form({ at_local: "2026-11-14T09:00" }));
    expect(res).toMatchObject({ fieldErrors: { at_local: "time_before_previous" }, values: { at_local: "2026-11-14T09:00", at_limit: "2026-11-14T21:32:10.250Z" } });
    for (const details of [null, "", "yesterday", "2026-02-30T10:00:00Z"]) {
      tableResults.load_list = [current()];
      rpcResult = { data: null, error: { code: "P0001", message: "time_before_previous", details } };
      const r = await advanceLoad({}, form({ at_local: "2026-11-14T09:00" }));
      expect(r.fieldErrors).toEqual({ at_local: "time_before_previous" });
      expect(r.values?.at_limit).toBeUndefined();
    }
  });

  it("F4: at_local is read in the current stop's zone from the server, in the session's room", async () => {
    tableResults.load_list = [current("America/Denver")];
    await expect(advanceLoad({}, form({ at_local: "2026-11-16T08:00" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledWith("advance_load", { p_org: ROOM, p_load_id: LOAD, p_expected_updated_at: UPDATED, p_at: "2026-11-16T15:00:00.000Z", p_confirmed: false });
    const roomFilters = eqCalls.filter(([c]) => c === "organization_id");
    expect(roomFilters.length).toBeGreaterThan(0);
    expect(roomFilters.every(([, v]) => v === ROOM)).toBe(true);
  });

  it("decision 12: step_too_fast asks (minutes, miles, place and the stop's zone in values); confirm_time=1 passes p_confirmed", async () => {
    tableResults.load_list = [current("America/Denver")];
    rpcResult = { data: null, error: { code: "P0001", message: "step_too_fast", details: "12;380;Prairie Foods DC" } };
    expect(await advanceLoad({}, form())).toMatchObject({ fieldErrors: { at_local: "step_too_fast" }, values: { too_fast: "12;380;Prairie Foods DC", at_zone: "America/Denver" } });
    tableResults.load_list = [current("America/Denver")];
    rpcResult = { data: "at_receiver", error: null };
    await expect(advanceLoad({}, form({ at_local: "2026-11-16T08:00", confirm_time: "1" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenLastCalledWith("advance_load", expect.objectContaining({ p_confirmed: true, p_at: "2026-11-16T15:00:00.000Z" }));
  });

  it("F4: a posted at_tz equal to the stop's zone is accepted; a different one is invalid_input", async () => {
    tableResults.load_list = [current("America/Denver")];
    await expect(advanceLoad({}, form({ at_local: "2026-11-16T08:00", at_tz: "America/Denver" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    tableResults.load_list = [current("America/Denver")];
    rpc.mockClear();
    expect(await advanceLoad({}, form({ at_local: "2026-11-16T08:00", at_tz: "America/New_York" }))).toMatchObject({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("F4: without a current stop the room's zone is used", async () => {
    tableResults.load_list = [current(null)];
    await expect(advanceLoad({}, form({ at_local: "2026-11-16T09:00" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledWith("advance_load", expect.objectContaining({ p_at: "2026-11-16T15:00:00.000Z" }));
  });

  it("F4: both at and at_local is invalid_input; a malformed or calendar-invalid at is a field error", async () => {
    expect(await advanceLoad({}, form({ at: "2026-11-16T15:00:00.000Z", at_local: "2026-11-16T08:00" }))).toMatchObject({ error: "invalid_input" });
    expect(await advanceLoad({}, form({ at: "2026-02-30T15:00:00Z" }))).toMatchObject({ fieldErrors: { at_local: "invalid" } });
    expect(await advanceLoad({}, form({ at: "2026-11-16T15:00" }))).toMatchObject({ fieldErrors: { at_local: "invalid" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a time the clocks skip in the stop's zone is nonexistent_time", async () => {
    tableResults.load_list = [current("America/Chicago")];
    expect(await advanceLoad({}, form({ at_local: "2027-03-14T02:30" }))).toMatchObject({ fieldErrors: { at_local: "nonexistent_time" } });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the other status dialogs (F3)", () => {
  it("step back: a crew refusal from the database (a race) carries the way out (review 3, Minor 3)", async () => {
    for (const [message, code] of [["driver_inactive", "back_driver_inactive"], ["asset_archived", "back_asset_archived"]]) {
      tableResults.load_list = [current()];
      rpcResult = { data: null, error: { code: "P0001", message, details: "driver_id" } };
      const res = await stepBackLoad({}, form({ note: "Wrong" }));
      expect(res).toMatchObject({ error: code });
      expect(res.fieldErrors).toBeUndefined();
    }
  });

  it("A1 fix round 1, ruling 2: billing_started from the database (a race) reads by who is acting", async () => {
    const refuse = async (billing: string) => {
      tableResults.load_list = [current(), { data: { billing_status: billing }, error: null }];
      rpcResult = { data: null, error: { code: "P0001", message: "billing_started" } };
      return stepBackLoad({}, form({ note: "Wrong" }));
    };
    expect(await refuse("ready_to_bill")).toMatchObject({ error: "billing_started_can_reset" });
    expect(await refuse("paid")).toMatchObject({ error: "billing_started" }); // paid: nobody can reset it
    // Phase 5: billed is undone by voiding the invoice, and the refusal says so.
    expect(await refuse("billed")).toMatchObject({ error: "billing_started_void" });
    accountingEdit = false;
    expect(await refuse("ready_to_bill")).toMatchObject({ error: "billing_started" });
    enabledModules = ["loads"];
    expect(await refuse("billed")).toMatchObject({ error: "billing_switched_off_locked" });
    // The billing status after the refusal cannot be read: the right alone decides.
    accountingEdit = true;
    enabledModules = ["loads", "accounting"];
    tableResults.load_list = [current(), { data: null, error: { message: "boom" } }];
    rpcResult = { data: null, error: { code: "P0001", message: "billing_started" } };
    expect(await stepBackLoad({}, form({ note: "Wrong" }))).toMatchObject({ error: "billing_started_can_reset" });
  });

  it("cancel and billing show a crew-addressed refusal as the form error", async () => {
    for (const run of [
      () => cancelLoad({}, form({ note: "Gone" })),
      () => setLoadBillingStatus({}, form({ to: "ready_to_bill" })),
    ]) {
      tableResults.load_list = [current()];
      rpcResult = { data: null, error: { code: "P0001", message: "driver_inactive", details: "driver_id" } };
      const res = await run();
      expect(res).toMatchObject({ error: "driver_inactive" });
      expect(res.fieldErrors).toBeUndefined();
    }
  });

  it("note_required stays on the note", async () => {
    tableResults.load_list = [current()];
    rpcResult = { data: null, error: { code: "P0001", message: "note_required" } };
    expect(await stepBackLoad({}, form({ note: "" }))).toMatchObject({ fieldErrors: { note: "note_required" } });
  });
});

describe("assignLoad", () => {
  it("a malformed updated_at is invalid_input before any read or call", async () => {
    expect(await assignLoad({}, form({ updated_at: "yesterday", driver_id: DRIVER }))).toMatchObject({ error: "invalid_input" });
    expect(await assignLoad({}, form({ updated_at: "2026-02-30T10:00:00Z", driver_id: DRIVER }))).toMatchObject({ error: "invalid_input" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("keeps the crew refusals on the crew fields", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "asset_archived", details: "truck_id" } };
    expect(await assignLoad({}, form({ driver_id: DRIVER }))).toMatchObject({ fieldErrors: { truck_id: "asset_archived" } });
    rpcResult = { data: null, error: { code: "P0001", message: "stops_invalid", details: "route" } };
    expect(await assignLoad({}, form({ driver_id: DRIVER }))).toMatchObject({ error: "stops_invalid" });
  });
});

describe("assignLoad with the crew the load already has (polish A, item 8; fix round 1, ruling 1)", () => {
  const TRUCK = "66666666-6666-4666-8666-666666666666";
  const TRAILER = "77777777-7777-4777-8777-777777777777";
  const crew = (patch: Record<string, unknown> = {}) => ({ data: { driver_id: DRIVER, co_driver_id: null, truck_id: TRUCK, trailer_id: TRAILER, updated_at: UPDATED, ...patch }, error: null });
  const posted = (extra: Record<string, string> = {}) => form({ driver_id: DRIVER, truck_id: TRUCK, trailer_id: TRAILER, ...extra });

  it("the same crew with a driver terminated since: the function is called and driver_inactive lands on the driver field", async () => {
    tableResults.load_list = [crew()];
    rpcResult = { data: null, error: { code: "P0001", message: "driver_inactive", details: "driver_id" } };
    expect(await assignLoad({}, posted())).toMatchObject({ fieldErrors: { driver_id: "driver_inactive" } });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("the same crew with the truck or the trailer archived since: asset_archived on that field", async () => {
    for (const field of ["truck_id", "trailer_id"]) {
      rpc.mockClear();
      tableResults.load_list = [crew()];
      rpcResult = { data: null, error: { code: "P0001", message: "asset_archived", details: field } };
      expect(await assignLoad({}, posted())).toMatchObject({ fieldErrors: { [field]: "asset_archived" } });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(audit).not.toHaveBeenCalled();
    }
  });

  it("an unchanged valid crew: one call, the dialog closes as after a save, no audit row; the before-read is room-bound", async () => {
    tableResults.load_list = [crew()];
    await expect(assignLoad({}, posted())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("assign_load", { p_org: ROOM, p_load_id: LOAD, p_expected_updated_at: UPDATED, p_driver_id: DRIVER, p_co_driver_id: null, p_truck_id: TRUCK, p_trailer_id: TRAILER });
    expect(audit).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledTimes(1);
    const roomFilters = eqCalls.filter(([c]) => c === "organization_id");
    expect(roomFilters.length).toBeGreaterThan(0);
    expect(roomFilters.every(([, v]) => v === ROOM)).toBe(true);
  });

  it("a trip load's new crew goes to the trip and a failure shows on the card; a delivered load's crew stays its own (final review, I5)", async () => {
    const TRIP = "99999999-9999-4999-8999-999999999999";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    tableResults.load_list = [crew({ trip_id: TRIP, status: "assigned" })];
    tripNotice = "trip_crew_not_copied";
    await expect(assignLoad({}, posted({ trailer_id: "" }))).rejects.toMatchObject({ href: expect.stringContaining("notice=trip_crew_not_copied") });
    expect(tripSync).toHaveBeenCalledTimes(1);
    tripSync.mockClear();
    tableResults.load_list = [crew({ trip_id: TRIP, status: "delivered" })];
    await expect(assignLoad({}, posted({ trailer_id: "" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(tripSync).not.toHaveBeenCalled();
    tripNotice = undefined;
  });

  it("an empty crew on a load without one: one call, no audit row", async () => {
    tableResults.load_list = [crew({ driver_id: null, co_driver_id: null, truck_id: null, trailer_id: null })];
    await expect(assignLoad({}, form({ driver_id: "", truck_id: "", trailer_id: "" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a changed crew (any one unit): one call, one audit row", async () => {
    for (const extra of [{ trailer_id: "" }, { truck_id: "" }, { driver_id: "" }, { trailer_id: "88888888-8888-4888-8888-888888888888" }] as Record<string, string>[]) {
      rpc.mockClear();
      audit.mockClear();
      tableResults.load_list = [crew()];
      await expect(assignLoad({}, posted(extra))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(audit).toHaveBeenCalledTimes(1);
    }
  });

  it("A1, addition 2: the audit row carries the crew before when it was read at the posted version", async () => {
    tableResults.load_list = [crew()];
    await expect(assignLoad({}, posted({ trailer_id: "" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(audit.mock.calls[0][0].payload).toEqual({ driver_id: DRIVER, co_driver_id: null, truck_id: TRUCK, trailer_id: null, before: { driver_id: DRIVER, co_driver_id: null, truck_id: TRUCK, trailer_id: TRAILER } });
    audit.mockClear();
    tableResults.load_list = [crew({ updated_at: "2026-11-16T15:05:00.000001+00:00" })];
    await expect(assignLoad({}, posted({ trailer_id: "" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(audit.mock.calls[0][0].payload).not.toHaveProperty("before");
  });

  it("a stale form: the function answers stale_record", async () => {
    tableResults.load_list = [crew({ updated_at: "2026-11-16T15:05:00.000001+00:00" })];
    rpcResult = { data: null, error: { code: "P0001", message: "stale_record" } };
    expect(await assignLoad({}, posted())).toMatchObject({ error: "stale_record" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it("when the before-crew is not known (failed read, or read at another version) the save is audited as before", async () => {
    tableResults.load_list = [{ data: null, error: { message: "boom" } }];
    await expect(assignLoad({}, posted())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
    rpc.mockClear();
    audit.mockClear();
    tableResults.load_list = [crew({ updated_at: "2026-11-16T15:05:00.000001+00:00" })];
    await expect(assignLoad({}, posted())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledTimes(1);
  });
});

describe("revalidation of the page the action came from (Phase 3, /live)", () => {
  it("an action posted from /live revalidates /live as well as /loads", async () => {
    tableResults.load_list = [current()];
    await expect(advanceLoad({}, form({ returnTo: `/live?id=${LOAD}&status=1&layer=free` }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(revalidatePath.mock.calls.map((c) => c[0]).sort()).toEqual(["/live", "/loads"]);
    expect(redirect).toHaveBeenCalledWith(`/live?id=${LOAD}&layer=free`);
  });

  it("from /loads it revalidates /loads once", async () => {
    tableResults.load_list = [current()];
    await expect(advanceLoad({}, form())).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(revalidatePath.mock.calls).toEqual([["/loads"]]);
  });

  it("another in-app page revalidates nothing extra: only /loads and /live are ever revalidated (final review A, Minor 9)", async () => {
    for (const returnTo of ["/drivers?tab=all", "/settings/team", "/loads/other", "/live/x", "/"]) {
      tableResults.load_list = [current()];
      revalidatePath.mockClear();
      await expect(advanceLoad({}, form({ returnTo }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
      expect(revalidatePath.mock.calls, returnTo).toEqual([["/loads"]]);
    }
  });

  it("a hostile returnTo revalidates nothing extra", async () => {
    for (const returnTo of ["https://evil.example/live", "//evil.example/live", "/\\evil.example", "javascript:alert(1)", ""]) {
      tableResults.load_list = [current()];
      revalidatePath.mockClear();
      await expect(advanceLoad({}, form({ returnTo }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
      expect(revalidatePath.mock.calls).toEqual([["/loads"]]);
    }
  });
});

describe("setLoadBillingStatus: the POD requirement (Phase 5)", () => {
  const delivered = (pod_state: "none" | "pending" | "accepted") => ({
    data: { id: LOAD, status: "delivered", billing_status: "not_ready", driver_id: DRIVER, truck_id: "t", delivered_at: UPDATED, updated_at: UPDATED, current_stop_tz: null, pod_state },
    error: null,
  });

  it("passes the override only when posted, and records it only when it was used", async () => {
    tableResults.load_list = [delivered("none")];
    rpcResult = { data: null, error: null };
    await expect(setLoadBillingStatus({}, form({ to: "ready_to_bill", note: "Receiver emailed it", pod_override: "on" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledWith("set_load_billing_status", expect.objectContaining({ p_org: ROOM, p_to: "ready_to_bill", p_note: "Receiver emailed it", p_pod_override: true }));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "billing_status", payload: { from: "not_ready", to: "ready_to_bill", note: "Receiver emailed it", pod_override: true } }));

    audit.mockClear();
    rpc.mockClear();
    tableResults.load_list = [delivered("accepted")];
    await expect(setLoadBillingStatus({}, form({ to: "ready_to_bill", pod_override: "on" }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ payload: { from: "not_ready", to: "ready_to_bill", note: null } }));

    rpc.mockClear();
    tableResults.load_list = [delivered("none")];
    rpcResult = { data: null, error: { code: "P0001", message: "pod_required" } };
    expect(await setLoadBillingStatus({}, form({ to: "ready_to_bill" }))).toMatchObject({ error: "pod_required" });
    expect(rpc).toHaveBeenCalledWith("set_load_billing_status", expect.objectContaining({ p_pod_override: false }));
  });

  it("a manual move into billed is the invoice's: invoice_required is the form's error", async () => {
    tableResults.load_list = [delivered("accepted")];
    rpcResult = { data: null, error: { code: "P0001", message: "invoice_required" } };
    expect(await setLoadBillingStatus({}, form({ to: "billed" }))).toMatchObject({ error: "invoice_required" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("assignLoad, team loads (Task 2)", () => {
  const TRUCK = "66666666-6666-4666-8666-666666666666";
  const CO = "99999999-9999-4999-8999-999999999999";
  const crew = (patch: Record<string, unknown> = {}) => ({ data: { driver_id: DRIVER, co_driver_id: null, truck_id: TRUCK, trailer_id: null, updated_at: UPDATED, ...patch }, error: null });

  it("passes the co-driver to assign_load and audits it with the crew before", async () => {
    tableResults.load_list = [crew()];
    await expect(assignLoad({}, form({ driver_id: DRIVER, co_driver_id: CO, truck_id: TRUCK }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(rpc).toHaveBeenCalledWith("assign_load", expect.objectContaining({ p_driver_id: DRIVER, p_co_driver_id: CO }));
    expect(audit.mock.calls[0][0].payload).toMatchObject({ co_driver_id: CO, before: { co_driver_id: null } });
  });

  it("the same person on both seats, or a co-driver without a driver, is refused before the call", async () => {
    expect(await assignLoad({}, form({ driver_id: DRIVER, co_driver_id: DRIVER }))).toMatchObject({ fieldErrors: { co_driver_id: "co_driver_same" } });
    expect(await assignLoad({}, form({ driver_id: "", co_driver_id: CO }))).toMatchObject({ fieldErrors: { co_driver_id: "co_driver_needs_driver" } });
    expect(await assignLoad({}, form({ driver_id: DRIVER, co_driver_id: "x" }))).toMatchObject({ fieldErrors: { co_driver_id: "invalid" } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a co-driver refusal from the database lands on the co-driver field", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "driver_cdl_expired", details: "co_driver_id" } };
    expect(await assignLoad({}, form({ driver_id: DRIVER, co_driver_id: CO, truck_id: TRUCK }))).toMatchObject({ fieldErrors: { co_driver_id: "driver_cdl_expired" } });
  });

  it("removing the co-driver is a change: one audit row", async () => {
    tableResults.load_list = [crew({ co_driver_id: CO })];
    await expect(assignLoad({}, form({ driver_id: DRIVER, co_driver_id: "", truck_id: TRUCK }))).rejects.toMatchObject({ message: "NEXT_REDIRECT" });
    expect(audit).toHaveBeenCalledTimes(1);
  });
});

describe("setActualMiles (0044)", () => {
  const delivered = () => ({ data: { ...current().data, status: "delivered", delivered_at: "2026-11-20T18:00:00Z" }, error: null });

  it("clearing actual miles returns to automatic and asks the odometer again", async () => {
    tableResults = { load_list: [delivered()], loads: [{ data: [{ id: LOAD }], error: null }] };
    await expect(setActualMiles({}, form({ actual_loaded_mi: "", actual_empty_mi: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(updates).toEqual([{ table: "loads", patch: { actual_loaded_mi: null, actual_empty_mi: null, actual_mi_manual: false } }]);
    expect(eqCalls).toEqual(expect.arrayContaining([["organization_id", ROOM], ["id", LOAD], ["updated_at", UPDATED]]));
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entityType: "load", entityId: LOAD, action: "actual_miles", payload: { actual_loaded_mi: null, actual_empty_mi: null, actual_mi_manual: false } }));
    expect(afterCalls).toHaveLength(1);
    await afterCalls[0]();
    expect(fillAfter).toHaveBeenCalledWith(ROOM, LOAD);
  });

  it("a typed value sets manual and leaves the odometer alone", async () => {
    tableResults = { load_list: [delivered()], loads: [{ data: [{ id: LOAD }], error: null }] };
    await expect(setActualMiles({}, form({ actual_loaded_mi: "1262.4", actual_empty_mi: "" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(updates[0].patch).toEqual({ actual_loaded_mi: 1262.4, actual_empty_mi: null, actual_mi_manual: true });
    expect(afterCalls).toHaveLength(0);
  });

  it("rejects 10000.1 and two decimals as field errors before any write", async () => {
    tableResults = { load_list: [delivered()] };
    expect(await setActualMiles({}, form({ actual_loaded_mi: "10000.1", actual_empty_mi: "12.25" }))).toMatchObject({ fieldErrors: { actual_loaded_mi: "invalid", actual_empty_mi: "invalid" } });
    expect(updates).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("stale gives stale_record", async () => {
    tableResults = { load_list: [delivered()], loads: [{ data: [], error: null }] };
    expect(await setActualMiles({}, form({ actual_loaded_mi: "500", actual_empty_mi: "90" }))).toMatchObject({ error: "stale_record" });
    expect(audit).not.toHaveBeenCalled();
  });
});
