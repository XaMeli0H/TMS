// The sync core against a recording fake of the service client and a fake
// fetch. No test makes a network request and no real token exists: the token
// strings below are obviously fake.
import { deadlineIn, ROOM_HEADROOM_MS, type Deadline } from "./budget";
import type { DriverContext } from "./driver";
import { runRoomSync, runSweep } from "./sync-core";
import { syncErrorText } from "./sync-plan";
import { boundTo, fakeAdmin, type Answer } from "./testing/fake-admin";
import type { TelematicsDriver } from "./types";

// createDriver is wrapped (not replaced): every driver call's options are
// recorded, and a test can make one method throw anything at all.
const hook = vi.hoisted(() => ({
  calls: [] as { method: string; opts: unknown }[],
  throwIn: null as null | { method: string; error: unknown },
}));
vi.mock("./driver", async (importOriginal) => {
  const real = await importOriginal<typeof import("./driver")>();
  return {
    ...real,
    createDriver: (conn: Parameters<typeof real.createDriver>[0], ctx: DriverContext): TelematicsDriver => {
      const d = real.createDriver(conn, ctx);
      const wrap =
        <A extends unknown[], R>(method: string, fn: (...a: A) => Promise<R>) =>
        async (...a: A): Promise<R> => {
          hook.calls.push({ method, opts: a[0] });
          if (hook.throwIn?.method === method) throw hook.throwIn.error;
          return fn(...a);
        };
      return {
        listVehicles: wrap("listVehicles", d.listVehicles),
        getPositions: wrap("getPositions", d.getPositions),
        getHosClocks: d.getHosClocks ? wrap("getHosClocks", d.getHosClocks) : undefined,
        checkCapabilities: wrap("checkCapabilities", d.checkCapabilities),
      };
    },
  };
});

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const TOKEN = { [A]: "fake-token-room-a-0001", [B]: "fake-token-room-b-0002" } as Record<string, string>;
const NOW = new Date("2026-11-14T15:00:00Z");
/** The claim id the fake database hands out for a room (fix round 1: a claim is a uuid, finish names it). */
const CLAIM = (org: string) => `c1a1a000-0000-4000-8000-0000000000${org.slice(-2)}`;
const now = () => NOW;

type Row = Record<string, unknown>;

/** Rows of one room: a truck matched by unit number, its driver on an open assignment. */
function roomRows(org: string, provider: "samsara" | "simulator", extra: { cursor?: string | null } = {}) {
  const p = org.slice(-2);
  return {
    telematics_connections: [{ organization_id: org, provider, config: {}, feed_cursor: extra.cursor ?? null, is_enabled: true }],
    trucks: [
      { id: `${p}-t1`, organization_id: org, unit_number: "101", vin: null, external_vehicle_id: null, archived_at: null },
      { id: `${p}-t9`, organization_id: org, unit_number: "999", vin: null, external_vehicle_id: null, archived_at: "2026-01-01T00:00:00Z" },
    ],
    drivers: [
      { id: `${p}-d1`, organization_id: org, driver_number: "D1", first_name: "Dana", last_name: "Reyes", external_driver_id: "sd1", archived_at: null },
      { id: `${p}-d2`, organization_id: org, driver_number: "D2", first_name: "Lee", last_name: "Park", external_driver_id: null, archived_at: null },
    ],
    equipment_assignments: [{ id: `${p}-a1`, organization_id: org, driver_id: `${p}-d2`, asset_type: "truck", truck_id: `${p}-t1`, ended_at: null }],
    loads: [] as Row[],
    load_stops: [] as Row[],
  };
}

function merge(...rooms: Record<string, Row[]>[]): Record<string, Row[]> {
  const out: Record<string, Row[]> = {};
  for (const r of rooms) for (const [k, v] of Object.entries(r)) out[k] = [...(out[k] ?? []), ...v];
  return out;
}

/** The fake database: claims succeed, secrets come from TOKEN, upserts return their row count. */
function db(tables: Record<string, Row[]>, override: (fn: string, args: Record<string, unknown>) => Answer | undefined = () => undefined) {
  return fakeAdmin({
    tables,
    rpc: (fn, args) => {
      const o = override(fn, args);
      if (o) return o;
      switch (fn) {
        case "telematics_enabled_rooms":
          return { data: [...new Set(tables.telematics_connections.map((c) => c.organization_id))], error: null };
        case "claim_telematics_sync":
          return { data: CLAIM(args.p_org as string), error: null };
        case "get_room_secret":
          return { data: TOKEN[args.p_org as string] ?? null, error: null };
        case "upsert_truck_positions":
        case "upsert_driver_hos":
          return { data: (args.p_rows as unknown[]).length, error: null };
        case "finish_telematics_sync":
          return { data: args.p_claim === CLAIM(args.p_org as string), error: null };
        default:
          throw new Error(`unexpected rpc ${fn}`);
      }
    },
  });
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const page = (data: unknown[], endCursor = "") => json({ data, pagination: { endCursor, hasNextPage: false } });
const VEHICLES = () => page([{ id: "v1", name: "Unit 101", vin: null }]);
const FEED = () =>
  page([{ id: "v1", gps: [{ time: "2026-11-14T14:59:00Z", latitude: 41.8781, longitude: -87.6298, headingDegrees: 90, speedMilesPerHour: 52 }] }], "cur-1");
const CLOCKS = () =>
  page([
    {
      driver: { id: "sd1", name: "Dana Reyes" },
      currentDutyStatus: { hosStatusType: "driving" },
      currentVehicle: { id: "v1" },
      clocks: { drive: { driveRemainingDurationMs: 36_000_000 }, shift: { shiftRemainingDurationMs: 46_800_000 }, cycle: { cycleRemainingDurationMs: 180_000_000 } },
    },
  ]);

type Route = (path: string, token: string) => Response | Promise<Response>;
/** Fake fetch: the token picks the room, the path picks the answer. */
function fakeFetch(route: Route) {
  const seen: { url: string; token: string }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = (init?.headers as Record<string, string>).Authorization;
    const token = auth.replace(/^Bearer /, "");
    seen.push({ url: url.href, token });
    return route(url.pathname, token);
  });
  return { fetch: fn as unknown as typeof fetch, seen, fn };
}
const healthy: Route = (path) => (path === "/fleet/vehicles" ? VEHICLES() : path === "/fleet/vehicles/stats/feed" ? FEED() : CLOCKS());

const finishOf = (d: ReturnType<typeof db>, org: string) => d.calls("finish_telematics_sync").filter((c) => c.p_org === org);

beforeEach(() => {
  hook.calls = [];
  hook.throwIn = null;
});

describe("runRoomSync", () => {
  it("syncs a Samsara room: claim, connection, token, vehicles, positions, clocks, finish ok", async () => {
    const d = db(roomRows(A, "samsara", { cursor: "stored-cursor" }));
    const f = fakeFetch(healthy);
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toEqual({
      organizationId: A,
      ok: true,
      positions: 1,
      clocks: 1,
      rejected: { future: 0, invalid: 0, unmatched: 0 },
      rejectedClocks: { future: 0, invalid: 0, unmatched: 0, ambiguous: 0 },
    });
    expect(d.rpcs.map((c) => c.fn)).toEqual([
      "claim_telematics_sync",
      "get_room_secret",
      "upsert_truck_positions",
      "upsert_driver_hos",
      "finish_telematics_sync",
    ]);
    expect(d.calls("claim_telematics_sync")).toEqual([{ p_org: A, p_manual: false }]);
    expect(d.calls("upsert_truck_positions")[0]).toEqual({
      p_org: A,
      p_rows: [
        {
          truck_id: "aa-t1",
          lat: 41.8781,
          lng: -87.6298,
          heading_deg: 90,
          speed_mph: 52,
          odometer_mi: null,
          located_at: "2026-11-14T14:59:00.000Z",
          location_label: null,
          external_vehicle_id: "v1",
        },
      ],
    });
    // sd1 is Dana's external id: the clock is hers, not the assigned driver's.
    expect(d.calls("upsert_driver_hos")[0]).toMatchObject({ p_org: A, p_rows: [{ driver_id: "aa-d1", duty_status: "driving", drive_remaining_min: 600 }] });
    expect(finishOf(d, A)).toEqual([
      {
        p_org: A,
        p_claim: CLAIM(A),
        p_ok: true,
        p_code: null,
        p_error: null,
        p_cursor: "cur-1",
        p_retry_after_sec: null,
        p_capabilities: { vehicles: 1, gps: "available", hos: "available" },
      },
    ]);
    // The stored cursor went to the feed.
    expect(f.seen.find((s) => s.url.includes("/stats/feed"))!.url).toContain("after=stored-cursor");
  });

  it("binds every read to the room, reads only base tables, and writes only through the four functions (10а.3)", async () => {
    const d = db(merge(roomRows(A, "samsara"), roomRows(B, "samsara")));
    await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch });
    expect(d.queries.length).toBeGreaterThan(0);
    for (const q of d.queries) {
      expect(boundTo(q, A), `${q.table} ${JSON.stringify(q.ops)}`).toBe(true);
      expect(q.ops.map((o) => o.name)).not.toEqual(expect.arrayContaining(["insert"]));
    }
    expect(new Set(d.queries.map((q) => q.table))).toEqual(new Set(["telematics_connections", "trucks", "drivers", "equipment_assignments", "loads"]));
    const writes = new Set(d.rpcs.map((c) => c.fn).filter((fn) => fn !== "get_room_secret"));
    expect(writes).toEqual(new Set(["claim_telematics_sync", "upsert_truck_positions", "upsert_driver_hos", "finish_telematics_sync"]));
    for (const c of d.rpcs) expect(c.args.p_org).toBe(A);
  });

  it("does nothing when another run holds the claim (Review Focus 4)", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => (fn === "claim_telematics_sync" ? { data: null, error: null } : undefined));
    const f = fakeFetch(healthy);
    expect(await runRoomSync(d.client, A, { now, fetch: f.fetch })).toEqual({ organizationId: A, ok: false, skipped: "not_claimed", positions: 0, clocks: 0 });
    expect(hook.calls).toEqual([]);
    expect(f.fn).not.toHaveBeenCalled();
    expect(d.queries).toEqual([]);
    expect(d.rpcs.map((c) => c.fn)).toEqual(["claim_telematics_sync"]);
  });

  it("claims with the manual flag for Sync now", async () => {
    const d = db(roomRows(A, "samsara"));
    await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch, manual: true });
    expect(d.calls("claim_telematics_sync")).toEqual([{ p_org: A, p_manual: true }]);
  });

  it("keeps positions flowing when hours answer 403", async () => {
    const d = db(roomRows(A, "samsara"));
    const f = fakeFetch((path, token) => (path === "/fleet/hos/clocks" ? json({ message: "no" }, 403) : healthy(path, token)));
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, positions: 1, clocks: 0 });
    expect(d.calls("upsert_driver_hos")).toEqual([]);
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: true, p_capabilities: { vehicles: 1, gps: "available", hos: "not_licensed" } });
  });

  it("records retry_after from a 429", async () => {
    const d = db(roomRows(A, "samsara"));
    const f = fakeFetch((path, token) => (path === "/fleet/vehicles/stats/feed" ? json({}, 429, { "retry-after": "30" }) : healthy(path, token)));
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: false, code: "rate_limited" });
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: false, p_code: "rate_limited", p_error: syncErrorText("rate_limited"), p_retry_after_sec: 30, p_cursor: null });
    expect(d.calls("upsert_truck_positions")).toEqual([]);
  });

  it("waits 60 seconds after a 429 that names no delay", async () => {
    const d = db(roomRows(A, "samsara"));
    const f = fakeFetch((path, token) => (path === "/fleet/vehicles" ? json({}, 429) : healthy(path, token)));
    // Too little time left for the driver's own one-second wait: it hands the 429 back at once.
    await runRoomSync(d.client, A, { now, fetch: f.fetch, deadline: deadlineIn(2_500) });
    expect(finishOf(d, A)[0]).toMatchObject({ p_code: "rate_limited", p_retry_after_sec: 60 });
  });

  it("never records a provider body or the token as last_error", async () => {
    const d = db(roomRows(A, "samsara"));
    const f = fakeFetch((path, token) =>
      path === "/fleet/vehicles/stats/feed" ? new Response(`upstream said: Bearer ${token}`, { status: 500 }) : healthy(path, token),
    );
    await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(finishOf(d, A)[0].p_error).toBe("Samsara is not answering. The next sync will try again.");
    expect(JSON.stringify(d.rpcs.filter((c) => c.fn !== "get_room_secret"))).not.toContain(TOKEN[A]);
  });

  it("finishes no_token for samsara without a secret, and never calls the provider", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => (fn === "get_room_secret" ? { data: null, error: null } : undefined));
    const f = fakeFetch(healthy);
    expect(await runRoomSync(d.client, A, { now, fetch: f.fetch })).toMatchObject({ ok: false, code: "no_token", positions: 0 });
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: false, p_code: "no_token", p_error: syncErrorText("no_token"), p_retry_after_sec: null });
    expect(f.fn).not.toHaveBeenCalled();
    expect(hook.calls).toEqual([]);
  });

  it("treats a blank secret as no token", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => (fn === "get_room_secret" ? { data: "   ", error: null } : undefined));
    expect(await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch })).toMatchObject({ code: "no_token" });
  });

  it("sends the token trimmed, only in the Authorization header", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => (fn === "get_room_secret" ? { data: `  ${TOKEN[A]}\n`, error: null } : undefined));
    const f = fakeFetch(healthy);
    expect(await runRoomSync(d.client, A, { now, fetch: f.fetch })).toMatchObject({ ok: true });
    for (const s of f.seen) {
      expect(s.token).toBe(TOKEN[A]);
      expect(decodeURIComponent(s.url)).not.toContain(TOKEN[A]);
    }
  });

  it("passes the feed cursor on finish only once the positions it produced are written (fix round 1 ruling 5)", async () => {
    const ok = db(roomRows(A, "samsara"));
    await runRoomSync(ok.client, A, { now, fetch: fakeFetch(healthy).fetch });
    expect(finishOf(ok, A)[0]).toMatchObject({ p_ok: true, p_cursor: "cur-1" });

    // Positions were read and written, then hours failed: the cursor of the written rows goes with the failure.
    const failed = db(roomRows(A, "samsara"));
    const f = fakeFetch((path, token) => (path === "/fleet/hos/clocks" ? new Response("x", { status: 503 }) : healthy(path, token)));
    expect(await runRoomSync(failed.client, A, { now, fetch: f.fetch })).toMatchObject({ ok: false, code: "unavailable", positions: 1 });
    expect(finishOf(failed, A)[0]).toMatchObject({ p_ok: false, p_cursor: "cur-1", p_code: "unavailable" });

    // Positions read but their write failed: no cursor.
    const unwritten = db(roomRows(A, "samsara"), (fn) =>
      fn === "upsert_truck_positions" ? { data: null, error: { code: "08006", message: "connection lost" } } : undefined,
    );
    await runRoomSync(unwritten.client, A, { now, fetch: fakeFetch(healthy).fetch });
    expect(finishOf(unwritten, A)[0]).toMatchObject({ p_ok: false, p_cursor: null, p_code: "internal" });

    // The write of a later chunk failed: the cursor is not passed either (not every row was written).
    const many = roomRows(A, "samsara") as Record<string, Row[]>;
    many.trucks = Array.from({ length: 1001 }, (_, i) => ({ id: `aa-t${i}`, organization_id: A, unit_number: `U${i}`, vin: null, external_vehicle_id: `v${i}`, archived_at: null }));
    let calls = 0;
    const partial = db(many, (fn) => (fn === "upsert_truck_positions" && ++calls === 2 ? { data: null, error: { message: "boom" } } : undefined));
    const big = fakeFetch((path, token) =>
      path === "/fleet/vehicles"
        ? page(many.trucks.map((t) => ({ id: t.external_vehicle_id, name: t.unit_number, vin: null })))
        : path === "/fleet/vehicles/stats/feed"
          ? page(many.trucks.map((t) => ({ id: t.external_vehicle_id, gps: [{ time: "2026-11-14T14:59:00Z", latitude: 41.8, longitude: -87.6 }] })), "cur-big")
          : healthy(path, token),
    );
    await runRoomSync(partial.client, A, { now, fetch: big.fetch });
    expect(partial.calls("upsert_truck_positions")).toHaveLength(2);
    expect(finishOf(partial, A)[0]).toMatchObject({ p_ok: false, p_cursor: null });
  });

  it("keeps positions flowing when hours fail run after run: the cursor advances every run (fix round 1 ruling 5)", async () => {
    const tables = roomRows(A, "samsara");
    const conn = tables.telematics_connections[0];
    // The fake finish stores a cursor it is given, as the SQL does.
    const d = db(tables, (fn, args) => {
      if (fn !== "finish_telematics_sync") return undefined;
      if (typeof args.p_cursor === "string") conn.feed_cursor = args.p_cursor;
      return { data: true, error: null };
    });
    const f = fakeFetch((path, token) => {
      if (path === "/fleet/hos/clocks") return new Response("down", { status: 502 });
      return healthy(path, token);
    });
    const seenAfter: (string | null)[] = [];
    let n = 0;
    f.fn.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/fleet/vehicles/stats/feed") {
        seenAfter.push(url.searchParams.get("after"));
        n++;
        return page([{ id: "v1", gps: [{ time: `2026-11-14T14:5${n}:00Z`, latitude: 41.8, longitude: -87.6 }] }], `cur-${n}`);
      }
      void init;
      return url.pathname === "/fleet/vehicles" ? VEHICLES() : new Response("down", { status: 502 });
    });
    for (let run = 1; run <= 3; run++) {
      const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
      expect(r).toMatchObject({ ok: false, code: "unavailable", positions: 1 });
    }
    expect(seenAfter).toEqual([null, "cur-1", "cur-2"]);
    expect(conn.feed_cursor).toBe("cur-3");
    expect(finishOf(d, A).map((c) => [c.p_code, c.p_cursor])).toEqual([
      ["unavailable", "cur-1"],
      ["unavailable", "cur-2"],
      ["unavailable", "cur-3"],
    ]);
  });

  it("passes a deadline to every driver call", async () => {
    const deadline: Deadline = deadlineIn(45_000);
    await runRoomSync(db(roomRows(A, "samsara")).client, A, { now, fetch: fakeFetch(healthy).fetch, deadline });
    expect(hook.calls.map((c) => c.method)).toEqual(["listVehicles", "getPositions", "getHosClocks"]);
    for (const c of hook.calls) expect((c.opts as { deadline?: Deadline }).deadline).toBe(deadline);
    expect((hook.calls[1].opts as { after?: string | null }).after).toBeNull();
  });

  it("gives every call a deadline of its own when the caller gives none", async () => {
    await runRoomSync(db(roomRows(A, "samsara")).client, A, { now, fetch: fakeFetch(healthy).fetch });
    const deadlines = hook.calls.map((c) => (c.opts as { deadline?: Deadline }).deadline);
    expect(deadlines.every((x) => x !== undefined && typeof x.remainingMs === "function")).toBe(true);
    expect(new Set(deadlines).size).toBe(1);
  });

  it("finishes a room whose driver throws something that is not a TelematicsError", async () => {
    hook.throwIn = { method: "getPositions", error: new TypeError(`boom with Bearer ${TOKEN[A]}`) };
    const d = db(roomRows(A, "samsara"));
    expect(await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch })).toMatchObject({ ok: false, code: "internal" });
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: false, p_code: "internal", p_error: syncErrorText("internal") });
    expect(JSON.stringify(d.rpcs.filter((c) => c.fn !== "get_room_secret"))).not.toContain(TOKEN[A]);
  });

  it("finishes a room even when a non-Error value is thrown", async () => {
    hook.throwIn = { method: "listVehicles", error: "a string" };
    const d = db(roomRows(A, "samsara"));
    expect(await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch })).toMatchObject({ code: "internal" });
    expect(finishOf(d, A)).toHaveLength(1);
  });

  it("does not throw when the finish call itself fails, and reports internal", async () => {
    for (const failure of ["error", "throw"] as const) {
      const d = db(roomRows(A, "samsara"), (fn) => {
        if (fn !== "finish_telematics_sync") return undefined;
        if (failure === "throw") throw new Error("connection reset");
        return { data: null, error: { message: "boom" } };
      });
      const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch });
      expect(r).toMatchObject({ ok: false, code: "internal", positions: 1, clocks: 1 });
    }
  });

  it("reports internal when a write fails, and still finishes", async () => {
    const d = db(roomRows(A, "samsara"), (fn) =>
      fn === "upsert_truck_positions" ? { data: null, error: { code: "22023", message: "invalid_rows: row 1: lat" } } : undefined,
    );
    expect(await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch })).toMatchObject({ ok: false, code: "internal" });
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: false, p_code: "internal", p_cursor: null });
  });

  it("reports internal without finishing when the claim itself fails (the claim may not be ours)", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => (fn === "claim_telematics_sync" ? { data: null, error: { message: "down" } } : undefined));
    expect(await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch })).toEqual({ organizationId: A, ok: false, code: "internal", positions: 0, clocks: 0 });
    expect(finishOf(d, A)).toEqual([]);
  });

  it("reports internal without finishing when the claim call throws (fix round 1)", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => {
      if (fn === "claim_telematics_sync") throw new Error("socket hang up");
      return undefined;
    });
    const f = fakeFetch(healthy);
    expect(await runRoomSync(d.client, A, { now, fetch: f.fetch })).toEqual({ organizationId: A, ok: false, code: "internal", positions: 0, clocks: 0 });
    expect(d.rpcs.map((c) => c.fn)).toEqual(["claim_telematics_sync"]);
    expect(f.fn).not.toHaveBeenCalled();
  });

  it("treats a claim answer that is not a claim id as not claimed", async () => {
    for (const data of [true, false, "", 42, { id: "x" }]) {
      const d = db(roomRows(A, "samsara"), (fn) => (fn === "claim_telematics_sync" ? { data, error: null } : undefined));
      expect(await runRoomSync(d.client, A, { now, fetch: fakeFetch(healthy).fetch })).toMatchObject({ skipped: "not_claimed" });
      expect(finishOf(d, A)).toEqual([]);
    }
  });

  it("names its claim on finish, and reports stale_claim without retrying when the claim is no longer ours (fix round 1 ruling 1)", async () => {
    for (const failing of [false, true]) {
      const d = db(roomRows(A, "samsara"), (fn) => (fn === "finish_telematics_sync" ? { data: false, error: null } : undefined));
      const f = fakeFetch((path, token) => (failing && path === "/fleet/hos/clocks" ? new Response("x", { status: 500 }) : healthy(path, token)));
      const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
      expect(r).toMatchObject({ organizationId: A, ok: false, code: "stale_claim", positions: 1 });
      expect(finishOf(d, A)).toHaveLength(1);
      expect(finishOf(d, A)[0].p_claim).toBe(CLAIM(A));
    }
    // no_token finishes through the same path.
    const nt = db(roomRows(A, "samsara"), (fn) =>
      fn === "get_room_secret" ? { data: null, error: null } : fn === "finish_telematics_sync" ? { data: false, error: null } : undefined,
    );
    expect(await runRoomSync(nt.client, A, { now })).toMatchObject({ code: "stale_claim" });
    expect(finishOf(nt, A)).toHaveLength(1);
  });

  it("counts what it drops: an unmatched vehicle and a fix from the future", async () => {
    const d = db(roomRows(A, "samsara"));
    const f = fakeFetch((path, token) =>
      path === "/fleet/vehicles/stats/feed"
        ? page([
            { id: "v1", gps: [{ time: "2026-11-14T14:59:00Z", latitude: 41.8, longitude: -87.6 }] },
            { id: "v-unknown", gps: [{ time: "2026-11-14T14:59:00Z", latitude: 41.8, longitude: -87.6 }] },
          ])
        : healthy(path, token),
    );
    expect(await runRoomSync(d.client, A, { now, fetch: f.fetch })).toMatchObject({ ok: true, positions: 1, rejected: { unmatched: 1 } });
  });
});

// Fix wave W3 (final review B-I1, related): a clock that names no known driver
// lands on the driver of the truck's load (the truck-load rule), not on the
// truck's equipment holder; the holder only when the truck has no load.
describe("runRoomSync: a clock without a known driver id (fix wave W3)", () => {
  const UNKNOWN_CLOCK = () =>
    page([
      {
        driver: { id: "sd-unknown", name: "Somebody" },
        currentDutyStatus: { hosStatusType: "driving" },
        currentVehicle: { id: "v1" },
        clocks: { drive: { driveRemainingDurationMs: 3_600_000 }, shift: { shiftRemainingDurationMs: 7_200_000 }, cycle: { cycleRemainingDurationMs: 100_000_000 } },
      },
    ]);
  const route: Route = (path) => (path === "/fleet/vehicles" ? VEHICLES() : path === "/fleet/vehicles/stats/feed" ? FEED() : UNKNOWN_CLOCK());
  const load = (id: string, status: string, driver: string): Row => ({
    id, organization_id: A, status, truck_id: "aa-t1", driver_id: driver, archived_at: null, updated_at: "2026-11-14T14:00:00Z", loaded_mi: null, empty_mi: null, delivered_at: null,
  });
  const pickup = (id: string, loadId: string, at: string): Row => ({
    id, organization_id: A, load_id: loadId, sequence: 1, stop_type: "pickup", place_id: "p1", appointment_start: at, arrived_at: null, departed_at: null,
  });
  const tables = (loads: Row[], stops: Row[]) => {
    const r = roomRows(A, "samsara");
    return { ...r, drivers: [...r.drivers, { id: "aa-d3", organization_id: A, driver_number: "D3", first_name: "Rae", last_name: "Lund", external_driver_id: null, archived_at: null }], loads, load_stops: stops };
  };
  const driverOf = async (t: Record<string, Row[]>) => {
    const d = db(t);
    await runRoomSync(d.client, A, { now, fetch: fakeFetch(route).fetch });
    for (const q of d.queries) expect(boundTo(q, A), q.table).toBe(true);
    return (d.calls("upsert_driver_hos")[0]?.p_rows as { driver_id: string }[] | undefined)?.map((x) => x.driver_id);
  };

  it("lands on the driver of the load in transit, not on a planned load's driver nor on the truck's holder", async () => {
    // d2 holds t1; d3 drives l1 (in transit); d1 is planned on l2 with an earlier pickup and a smaller id.
    expect(await driverOf(tables([load("l2", "assigned", "aa-d1"), load("l3", "en_route_to_receiver", "aa-d3")], [pickup("s2", "l2", "2026-11-13T08:00:00Z"), pickup("s3", "l3", "2026-11-14T08:00:00Z")]))).toEqual(["aa-d3"]);
  });

  // Follow-up 1 (review 1, minor 1): a planned load's driver is not a guess for who is on the truck.
  describe("two trucks: X under way on T2 with his own clock, T1 held by Y", () => {
    const VEHICLES2 = () => page([{ id: "v1", name: "Unit 101", vin: null }, { id: "v2", name: "Unit 102", vin: null }]);
    const FEED2 = () =>
      page(
        ["v1", "v2"].map((id) => ({ id, gps: [{ time: "2026-11-14T14:59:00Z", latitude: 41.8781, longitude: -87.6298, headingDegrees: 90, speedMilesPerHour: 52 }] })),
        "cur-1",
      );
    const clock = (driverId: string, vehicle: string, driveMs: number) => ({
      driver: { id: driverId, name: "Someone" },
      currentDutyStatus: { hosStatusType: "driving" },
      currentVehicle: { id: vehicle },
      clocks: { drive: { driveRemainingDurationMs: driveMs }, shift: { shiftRemainingDurationMs: 7_200_000 }, cycle: { cycleRemainingDurationMs: 100_000_000 } },
    });
    // X (aa-d1, provider id sd1) names himself on v2; an unmapped person is logged in on v1.
    const CLOCKS2 = () => page([clock("sd1", "v2", 36_000_000), clock("sd-unknown", "v1", 3_600_000)]);
    const route2: Route = (path) => (path === "/fleet/vehicles" ? VEHICLES2() : path === "/fleet/vehicles/stats/feed" ? FEED2() : CLOCKS2());
    const run = async (t1LoadStatus: string, t1LoadDriver: string) => {
      const base = tables(
        [
          { ...load("l-x", "en_route_to_receiver", "aa-d1"), truck_id: "aa-t2" },
          load("l-t1", t1LoadStatus, t1LoadDriver),
        ],
        [pickup("s-x", "l-x", "2026-11-14T06:00:00Z"), pickup("s-t1", "l-t1", "2026-11-15T08:00:00Z")],
      );
      const t = { ...base, trucks: [...base.trucks, { id: "aa-t2", organization_id: A, unit_number: "102", vin: null, external_vehicle_id: null, archived_at: null }] };
      const d = db(t);
      const r = await runRoomSync(d.client, A, { now, fetch: fakeFetch(route2).fetch });
      const rows = (d.calls("upsert_driver_hos")[0]?.p_rows ?? []) as { driver_id: string; drive_remaining_min: number }[];
      return { r, byDriver: Object.fromEntries(rows.map((x) => [x.driver_id, x.drive_remaining_min])) };
    };

    it("T1's load only planned with X as driver: X keeps exactly his own clock, the unnamed one goes to T1's holder", async () => {
      const { r, byDriver } = await run("assigned", "aa-d1");
      expect(byDriver).toEqual({ "aa-d1": 600, "aa-d2": 60 });
      expect(r.rejectedClocks).toEqual({ future: 0, invalid: 0, unmatched: 0, ambiguous: 0 });
    });

    it("T1's load in transit with another driver: that driver gets the unnamed clock, X keeps his own", async () => {
      const { byDriver } = await run("en_route_to_shipper", "aa-d3");
      expect(byDriver).toEqual({ "aa-d1": 600, "aa-d3": 60 });
    });

    it("T1's load in transit with X as driver (not expected): X keeps the clock naming him, the inferred one is dropped", async () => {
      const { r, byDriver } = await run("en_route_to_shipper", "aa-d1");
      expect(byDriver).toEqual({ "aa-d1": 600 });
      expect(r.rejectedClocks).toMatchObject({ ambiguous: 1 });
    });
  });

  it("lands on the truck's holder when the truck has no load under way or planned", async () => {
    expect(await driverOf(tables([load("l4", "delivered", "aa-d3"), load("l5", "booked", "aa-d1")], []))).toEqual(["aa-d2"]);
  });
});

describe("runRoomSync: simulator rooms", () => {
  const SIM_TABLES = () => {
    const r = roomRows(A, "simulator");
    // d2 holds the truck on the open assignment; d1 drives the load (Task 4 ruling: the clock follows the load).
    return {
      ...r,
      drivers: r.drivers.map((x) => ({ ...x, external_driver_id: null })),
      loads: [
        // The truck's last delivery ended at p0 (Chicago): the empty leg to the pickup starts there.
        { id: "l0", organization_id: A, status: "delivered", truck_id: "aa-t1", driver_id: "aa-d2", archived_at: null, updated_at: "2026-11-13T20:00:00Z", loaded_mi: 100, empty_mi: 10, delivered_at: "2026-11-13T20:00:00Z" },
        { id: "l1", organization_id: A, status: "en_route_to_shipper", truck_id: "aa-t1", driver_id: "aa-d1", archived_at: null, updated_at: "2026-11-14T13:00:00Z", loaded_mi: null, empty_mi: null, delivered_at: null },
      ],
      load_stops: [
        { id: "s0", organization_id: A, load_id: "l0", sequence: 1, stop_type: "delivery", place_id: "p0", arrived_at: "2026-11-13T19:00:00Z", departed_at: "2026-11-13T20:00:00Z" },
        { id: "s1", organization_id: A, load_id: "l1", sequence: 1, stop_type: "pickup", place_id: "p1", arrived_at: null, departed_at: null },
        { id: "s2", organization_id: A, load_id: "l1", sequence: 2, stop_type: "delivery", place_id: "p2", arrived_at: null, departed_at: null },
      ],
      places: [
        { id: "p0", organization_id: A, lat: 41.8781, lng: -87.6298 },
        { id: "p1", organization_id: A, lat: 39.7684, lng: -86.1581 },
        { id: "p2", organization_id: A, lat: 39.9612, lng: -82.9988 },
      ],
      load_status_events: [
        { id: "e1", organization_id: A, load_id: "l1", field: "status", to_status: "en_route_to_shipper", occurred_at: "2026-11-14T14:00:00Z" },
      ],
    };
  };

  it("never reads the room's loads for the clock fallback: every simulator clock names its driver (review 1, minor 2)", async () => {
    const d = db(SIM_TABLES());
    await runRoomSync(d.client, A, { now });
    // loadSimWorld reads the active loads once; the clock step does not read them again.
    const activeReads = d.queries.filter((q) => q.table === "loads" && q.ops.some((o) => o.name === "in" && o.args[0] === "status"));
    expect(activeReads).toHaveLength(1);
  });

  it("loads the world, never reads a token, and puts the clock on the load's driver", async () => {
    const d = db(SIM_TABLES());
    const f = fakeFetch(healthy);
    const r = await runRoomSync(d.client, A, { now, fetch: f.fetch });
    expect(r).toMatchObject({ ok: true, positions: 1, clocks: 2 });
    expect(f.fn).not.toHaveBeenCalled();
    expect(d.calls("get_room_secret")).toEqual([]);
    const rows = d.calls("upsert_driver_hos")[0].p_rows as { driver_id: string; duty_status: string }[];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ driver_id: "aa-d1", duty_status: "driving" }),
        expect.objectContaining({ driver_id: "aa-d2", duty_status: "off_duty" }),
      ]),
    );
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: true, p_cursor: null, p_capabilities: { vehicles: 1, gps: "available", hos: "available" } });
    for (const q of d.queries) expect(boundTo(q, A), q.table).toBe(true);
  });

  it("matches a driver by its simulator id even when it has a provider id stored (final review B, minor 4)", async () => {
    const t = SIM_TABLES() as Record<string, Row[]>;
    t.drivers = t.drivers.map((x) => ({ ...x, external_driver_id: x.id === "aa-d1" ? "sd1" : "sd2" }));
    const d = db(t);
    expect(await runRoomSync(d.client, A, { now })).toMatchObject({ ok: true, clocks: 2, rejectedClocks: { unmatched: 0, ambiguous: 0 } });
    const rows = d.calls("upsert_driver_hos")[0].p_rows as { driver_id: string; duty_status: string }[];
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ driver_id: "aa-d1", duty_status: "driving" })]));
  });

  it("matches a truck by its simulator id even when it has a provider id stored", async () => {
    const t = SIM_TABLES() as Record<string, Row[]>;
    t.trucks = t.trucks.map((x) => ({ ...x, external_vehicle_id: "281474977075001" }));
    const d = db(t);
    expect(await runRoomSync(d.client, A, { now })).toMatchObject({ ok: true, positions: 1 });
  });

  it("finishes internal when the world cannot be read", async () => {
    const t = SIM_TABLES() as Record<string, Row[]>;
    delete t.load_status_events;
    const d = db(t);
    expect(await runRoomSync(d.client, A, { now })).toMatchObject({ ok: false, code: "internal" });
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: false, p_code: "internal" });
  });
});

describe("runSweep", () => {
  it("isolates rooms: a 401 in room A records auth and room B still syncs (Review Focus 2)", async () => {
    const d = db(merge(roomRows(A, "samsara"), roomRows(B, "samsara")));
    const f = fakeFetch((path, token) => (token === TOKEN[A] ? json({ message: "unauthorized" }, 401) : healthy(path, token)));
    const results = await runSweep(d.client, { now, fetch: f.fetch });
    const byRoom = Object.fromEntries(results.map((r) => [r.organizationId, r]));
    expect(byRoom[A]).toMatchObject({ ok: false, code: "auth", positions: 0 });
    expect(byRoom[B]).toMatchObject({ ok: true, positions: 1, clocks: 1 });
    expect(finishOf(d, A)[0]).toMatchObject({ p_ok: false, p_code: "auth", p_error: syncErrorText("auth") });
    expect(finishOf(d, B)[0]).toMatchObject({ p_ok: true });
    // Each room's writes name that room, and B's rows are B's trucks.
    expect(d.calls("upsert_truck_positions")).toEqual([expect.objectContaining({ p_org: B, p_rows: [expect.objectContaining({ truck_id: "bb-t1" })] })]);
    // No token crossed rooms.
    for (const s of f.seen) expect(s.token).toBe(s.token === TOKEN[A] ? TOKEN[A] : TOKEN[B]);
  });

  it("lists rooms only through telematics_enabled_rooms and visits them rotated", async () => {
    const d = db(merge(roomRows(A, "samsara"), roomRows(B, "samsara")));
    const minute0 = await runSweep(d.client, { now: () => new Date("2026-11-14T15:00:00Z"), fetch: fakeFetch(healthy).fetch });
    const minute1 = await runSweep(db(merge(roomRows(A, "samsara"), roomRows(B, "samsara"))).client, {
      now: () => new Date("2026-11-14T15:01:00Z"),
      fetch: fakeFetch(healthy).fetch,
    });
    expect(new Set([minute0[0].organizationId, minute1[0].organizationId])).toEqual(new Set([A, B]));
    expect(d.rpcs[0]).toEqual({ fn: "telematics_enabled_rooms", args: {} });
  });

  it("stops starting rooms when the budget runs low", async () => {
    const d = db(merge(roomRows(A, "samsara"), roomRows(B, "samsara")));
    const low: Deadline = { expired: () => false, remainingMs: () => 20_000 };
    expect(20_000).toBeLessThan(ROOM_HEADROOM_MS);
    const results = await runSweep(d.client, { now, fetch: fakeFetch(healthy).fetch, deadline: low });
    expect(results).toHaveLength(2);
    for (const r of results) expect(r).toEqual({ organizationId: r.organizationId, ok: false, skipped: "budget", positions: 0, clocks: 0 });
    expect(d.calls("claim_telematics_sync")).toEqual([]);
  });

  it("starts the next room after one whose finish fails", async () => {
    const d = db(merge(roomRows(A, "samsara"), roomRows(B, "samsara")), (fn, args) => {
      if (fn === "finish_telematics_sync" && args.p_org === A) throw new Error("finish failed");
      return undefined;
    });
    const results = await runSweep(d.client, { now, fetch: fakeFetch(healthy).fetch });
    expect(results.find((r) => r.organizationId === A)).toMatchObject({ ok: false, code: "internal" });
    expect(results.find((r) => r.organizationId === B)).toMatchObject({ ok: true });
  });

  it("throws when the room list cannot be read (the route answers 500 with a code)", async () => {
    const d = db(roomRows(A, "samsara"), (fn) => (fn === "telematics_enabled_rooms" ? { data: null, error: { message: "down" } } : undefined));
    await expect(runSweep(d.client, { now })).rejects.toThrow("telematics_rooms_unavailable");
  });

  it("never lets the token out: results, stored errors and console (ruling 3)", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    try {
      const d = db(merge(roomRows(A, "samsara"), roomRows(B, "samsara")));
      // The provider echoes the token in every failure it can produce.
      const f = fakeFetch((path, token) => {
        if (token === TOKEN[A]) return new Response(`{"message":"bad token Bearer ${token}"}`, { status: 401 });
        if (path === "/fleet/vehicles/stats/feed") return new Response(`server error for ${token}`, { status: 500 });
        throw new TypeError(`fetch failed: Authorization: Bearer ${token}`);
      });
      const results = await runSweep(d.client, { now, fetch: f.fetch });
      const outputs = [
        JSON.stringify(results),
        JSON.stringify(d.rpcs.filter((c) => c.fn !== "get_room_secret")),
        JSON.stringify(spies.map((s) => s.mock.calls)),
      ].join("\n");
      for (const t of Object.values(TOKEN)) expect(outputs).not.toContain(t);
      expect(results.map((r) => r.code).sort()).toEqual(["auth", "unavailable"]);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
