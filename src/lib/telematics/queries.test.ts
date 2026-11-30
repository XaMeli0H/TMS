// The settings screen's reads: the token state is a yes/no (unknown when the
// check fails, never a guess), the match table comes from a live vehicle list
// through an injected fake fetch (no request leaves the process), every read
// names the room, and a provider failure is a code, never the token or a body.
import { boundTo, fakeAdmin, type FakeAdmin } from "./testing/fake-admin";

const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const T1 = "aaaaaaaa-0000-4000-8000-000000000001";
const T2 = "aaaaaaaa-0000-4000-8000-000000000002";
const T3 = "aaaaaaaa-0000-4000-8000-000000000003";
const TX = "aaaaaaaa-0000-4000-8000-0000000000ff";
const TOKEN = "samsara-fake-token-DO-NOT-LEAK-0006";

let admin: FakeAdmin;
let userRows: Record<string, unknown>[] = [];
const userEqs: [string, unknown][] = [];
const hasRoomToken = vi.fn();
const readRoomToken = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const b = {
        select: () => b,
        eq: (k: string, v: unknown) => (userEqs.push([k, v]), b),
        maybeSingle: async () => ({ data: userRows.find((r) => userEqs.every(([k, v]) => r[k] === v)) ?? null, error: null }),
      };
      return b;
    },
  }),
}));
vi.mock("./secrets", () => ({ hasRoomToken: (...a: unknown[]) => hasRoomToken(...a), readRoomToken: (...a: unknown[]) => readRoomToken(...a) }));
const driverOverride = vi.hoisted(() => ({ noTrailers: false }));
vi.mock("./driver", async (orig) => {
  const mod = await orig<typeof import("./driver")>();
  return {
    ...mod,
    createDriver: (...a: Parameters<typeof mod.createDriver>) => {
      const d = mod.createDriver(...a);
      return driverOverride.noTrailers ? { ...d, listTrailers: undefined } : d;
    },
  };
});
vi.mock("./world", () => ({
  loadSimWorld: async () => ({
    trucks: [
      { id: T1, unit_number: "1041", vin: null },
      { id: T2, unit_number: "1042", vin: null },
    ],
    trailers: [
      { id: "bbbbbbbb-0000-4000-8000-000000000001", unit_number: "27730", status: "active", holderTruckId: null },
      { id: "bbbbbbbb-0000-4000-8000-000000000002", unit_number: "27731", status: "active", holderTruckId: null },
    ],
    drivers: [],
    loads: [],
    lastDrops: {},
  }),
}));

import { getMatchSummary, getTelematicsSettings, getTrailerMatchSummary, resetTrailerLists, probeRoomConnection, readSyncGate } from "./queries";
import { clearRoom, resetScreenCache, screenCacheSnapshot } from "./screen-cache";

function tables(provider: "samsara" | "simulator") {
  return {
    telematics_connections: [
      { organization_id: ROOM, provider, config: provider === "samsara" ? { baseUrl: "https://api.samsara.com" } : {}, is_enabled: true, last_error_code: null, retry_after: null, sync_started_at: null },
      { organization_id: OTHER, provider: "samsara", config: {}, is_enabled: false, last_error_code: "auth", retry_after: null, sync_started_at: null },
    ],
    trucks: [
      { id: T1, organization_id: ROOM, unit_number: "1041", vin: null, external_vehicle_id: null, archived_at: null, updated_at: "v1" },
      { id: T2, organization_id: ROOM, unit_number: "1042", vin: null, external_vehicle_id: "v-2", archived_at: null, updated_at: "v1" },
      { id: T3, organization_id: ROOM, unit_number: "1043", vin: null, external_vehicle_id: null, archived_at: null, updated_at: "v1" },
      { id: TX, organization_id: OTHER, unit_number: "1041", vin: null, external_vehicle_id: null, archived_at: null, updated_at: "v1" },
    ],
    truck_positions: [
      { truck_id: T1, organization_id: ROOM, located_at: "2026-11-14T20:00:00.000Z" },
      { truck_id: TX, organization_id: OTHER, located_at: "2026-11-14T20:00:00.000Z" },
    ],
  };
}

const vehiclesBody = {
  data: [
    { id: "v-1", name: "Truck 1041", vin: null },
    { id: "v-2", name: "Renamed", vin: null },
    { id: "v-9", name: "Yard tug", vin: null },
  ],
  pagination: { endCursor: "", hasNextPage: false },
};

beforeEach(() => {
  resetScreenCache();
  resetTrailerLists();
  admin = fakeAdmin({ tables: tables("samsara") });
  userRows = [];
  userEqs.length = 0;
  hasRoomToken.mockReset();
  readRoomToken.mockReset();
  readRoomToken.mockResolvedValue(TOKEN);
  driverOverride.noTrailers = false;
});

describe("getTelematicsSettings", () => {
  it("reads the room's row with the user's client and asks whether a token exists", async () => {
    userRows = [{ id: "c1", organization_id: ROOM, provider: "samsara" }, { id: "c2", organization_id: OTHER, provider: "simulator" }];
    hasRoomToken.mockResolvedValue(true);
    expect(await getTelematicsSettings(ROOM)).toEqual({ connection: userRows[0], hasToken: true });
    expect(userEqs).toEqual([["organization_id", ROOM]]);
    expect(hasRoomToken).toHaveBeenCalledWith(ROOM);
    expect(readRoomToken).not.toHaveBeenCalled();
  });

  it("is unknown (null), not false and not a crash, when the token check throws", async () => {
    hasRoomToken.mockRejectedValue(new Error("secret_read_failed"));
    expect(await getTelematicsSettings(ROOM)).toEqual({ connection: null, hasToken: null });
  });
});

describe("getMatchSummary", () => {
  it("matches a live Samsara list to the room's trucks, with names and last positions, through the injected fetch only", async () => {
    const calls: string[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url));
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
      return new Response(JSON.stringify(vehiclesBody), { status: 200, headers: { "content-type": "application/json" } });
    });
    const r = await getMatchSummary(ROOM, { fetch: fetch as unknown as typeof globalThis.fetch });
    if ("error" in r) throw new Error(`unexpected ${r.error}`);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((u) => u.startsWith("https://api.samsara.com/"))).toBe(true);
    expect(r.provider).toBe("samsara");
    expect(r.matched).toEqual([
      { truckId: T1, externalId: "v-1", via: "unit_number" },
      { truckId: T2, externalId: "v-2", via: "external_id" },
    ]);
    expect(r.trucksWithoutVehicle).toEqual([{ truckId: T3, unit: "1043" }]);
    expect(r.unknownVehicles.map((v) => v.externalId)).toEqual(["v-9"]);
    expect(r.trucks.map((t) => t.id)).toEqual([T1, T2, T3]);
    expect(r.vehicleNames).toEqual({ "v-1": "Truck 1041", "v-2": "Renamed", "v-9": "Yard tug" });
    expect(r.positionsAt).toEqual({ [T1]: "2026-11-14T20:00:00.000Z" });
    for (const q of admin.queries) expect(boundTo(q, ROOM)).toBe(true);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("matches simulator vehicles by their sim id, without a token", async () => {
    admin = fakeAdmin({ tables: tables("simulator") });
    const r = await getMatchSummary(ROOM);
    if ("error" in r) throw new Error(`unexpected ${r.error}`);
    expect(r.matched.map((m) => [m.truckId, m.via])).toEqual([
      [T1, "external_id"],
      [T2, "external_id"],
    ]);
    expect(r.trucksWithoutVehicle).toEqual([{ truckId: T3, unit: "1043" }]);
    expect(readRoomToken).not.toHaveBeenCalled();
  });

  it("is a code when the provider refuses, never its body or the token", async () => {
    const fetch = vi.fn(async () => new Response(`bad token ${TOKEN}`, { status: 401 }));
    const r = await getMatchSummary(ROOM, { fetch: fetch as unknown as typeof globalThis.fetch });
    expect(r).toEqual({ error: "auth" });
  });

  it("is no_token without a saved token, not_configured without a connection, internal when the token cannot be read", async () => {
    readRoomToken.mockResolvedValueOnce(null);
    expect(await getMatchSummary(ROOM)).toEqual({ error: "no_token" });
    readRoomToken.mockRejectedValueOnce(new Error("secret_read_failed"));
    expect(await getMatchSummary(ROOM)).toEqual({ error: "internal" });
    expect(await getMatchSummary("33333333-3333-4333-8333-333333333333")).toEqual({ error: "not_configured" });
  });

  it("gives up at the deadline instead of hanging the page (unavailable)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const fetch = vi.fn(async () => {
        vi.setSystemTime(Date.now() + 11_000);
        throw new DOMException("The operation timed out.", "TimeoutError");
      });
      expect(await getMatchSummary(ROOM, { fetch: fetch as unknown as typeof globalThis.fetch })).toEqual({ error: "unavailable" });
      const signal = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].signal;
      expect(signal).toBeInstanceOf(AbortSignal);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("probeRoomConnection", () => {
  it("reports the simulator's capabilities", async () => {
    admin = fakeAdmin({ tables: tables("simulator") });
    expect(await probeRoomConnection(ROOM)).toEqual({ provider: "simulator", report: { vehicles: 2, gps: "available", hos: "available" }, probed: { provider: "simulator", baseUrl: null } });
  });
  it("reports a Samsara refusal as a code", async () => {
    const fetch = vi.fn(async () => new Response("no", { status: 401 }));
    expect(await probeRoomConnection(ROOM, { fetch: fetch as unknown as typeof globalThis.fetch })).toEqual({ provider: "samsara", error: "auth" });
  });
});

describe("readSyncGate", () => {
  it("reads the room's gate columns only for the room", async () => {
    expect(await readSyncGate(ROOM)).toMatchObject({ is_enabled: true, last_error_code: null });
    expect(admin.queries.length).toBeGreaterThan(0);
    expect(admin.queries.every((q) => boundTo(q, ROOM))).toBe(true);
  });
});

// ── Fix round 1, ruling 1: provider calls from this screen are bounded ──
describe("provider calls from the settings screen (fix round 1)", () => {
  const T0 = Date.parse("2026-11-14T20:00:00Z");
  let clock = T0;
  const now = () => new Date(clock);
  let calls: string[] = [];
  let answer: () => Response = () => new Response(JSON.stringify(vehiclesBody), { status: 200, headers: { "content-type": "application/json" } });
  const fetch = (async (url: string | URL | Request) => {
    calls.push(new URL(String(url)).pathname);
    return answer();
  }) as unknown as typeof globalThis.fetch;
  const vehicleCalls = () => calls.filter((p) => p === "/fleet/vehicles").length;
  const conn = () => admin.queries.length; // reads are cheap; only provider calls are counted

  beforeEach(() => {
    resetScreenCache();
    clock = T0;
    calls = [];
    answer = () => new Response(JSON.stringify(vehiclesBody), { status: 200, headers: { "content-type": "application/json" } });
  });

  it("two views inside a minute make one provider call; the match is recomputed from the room's current trucks", async () => {
    const first = await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(1);
    // A hand-set vehicle id shows at once, without a new provider call.
    admin = fakeAdmin({ tables: { ...tables("samsara"), trucks: tables("samsara").trucks.map((t) => (t.id === T3 ? { ...t, external_vehicle_id: "v-9" } : t)) } });
    clock = T0 + 59_000;
    const second = await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(1);
    if ("error" in first || "error" in second) throw new Error("unexpected error");
    expect(first.matched.map((m) => m.truckId)).toEqual([T1, T2]);
    expect(second.matched.map((m) => [m.truckId, m.via])).toContainEqual([T3, "external_id"]);
    expect(conn()).toBeGreaterThan(0);
    clock = T0 + 60_000;
    await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(2);
  });

  it("a view after a region change makes a new call (another key), and clearRoom forces one too", async () => {
    await getMatchSummary(ROOM, { fetch, now });
    admin = fakeAdmin({ tables: { ...tables("samsara"), telematics_connections: tables("samsara").telematics_connections.map((c) => (c.organization_id === ROOM ? { ...c, config: { baseUrl: "https://api.eu.samsara.com" } } : c)) } });
    await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(2);
    expect(calls.length).toBe(2);
    clearRoom(ROOM);
    await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(3);
  });

  it("one room's list never serves another room", async () => {
    await getMatchSummary(ROOM, { fetch, now });
    const other = tables("samsara");
    admin = fakeAdmin({ tables: { ...other, telematics_connections: [{ ...other.telematics_connections[0], organization_id: OTHER }] } });
    const r = await getMatchSummary(OTHER, { fetch, now });
    expect(vehicleCalls()).toBe(2);
    if ("error" in r) throw new Error(r.error);
    expect(r.trucks.map((t) => t.id)).toEqual([TX]);
  });

  it("a rate-limited room makes no call from the page or from Test, and says until when", async () => {
    const until = "2026-11-14T20:05:00.000Z";
    const t = tables("samsara");
    admin = fakeAdmin({ tables: { ...t, telematics_connections: t.telematics_connections.map((c) => (c.organization_id === ROOM ? { ...c, last_error_code: "rate_limited", retry_after: until } : c)) } });
    expect(await getMatchSummary(ROOM, { fetch, now })).toEqual({ error: "wait", waitUntil: until });
    expect(await probeRoomConnection(ROOM, { fetch, now })).toEqual({ provider: "samsara", error: "wait", waitUntil: until });
    expect(calls).toEqual([]);
    expect(readRoomToken).not.toHaveBeenCalled();
    // A past retry_after binds nothing.
    clock = Date.parse(until);
    await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(1);
  });

  it("while rate-limited, a list already held is still shown, with the wait", async () => {
    await getMatchSummary(ROOM, { fetch, now });
    const until = "2026-11-14T20:05:00.000Z";
    const t = tables("samsara");
    admin = fakeAdmin({ tables: { ...t, telematics_connections: t.telematics_connections.map((c) => (c.organization_id === ROOM ? { ...c, last_error_code: "rate_limited", retry_after: until } : c)) } });
    clock = T0 + 120_000; // the held list is stale, but still the best there is
    const r = await getMatchSummary(ROOM, { fetch, now });
    expect(vehicleCalls()).toBe(1);
    if ("error" in r) throw new Error(r.error);
    expect(r.waitUntil).toBe(until);
    expect(r.matched).toHaveLength(2);
  });

  it("a 429 met by the page is not written anywhere, and blocks this screen's calls until its Retry-After", async () => {
    answer = () => new Response("slow down", { status: 429, headers: { "retry-after": "30" } });
    const r = await getMatchSummary(ROOM, { fetch, now });
    expect(r).toEqual({ error: "wait", waitUntil: new Date(T0 + 30_000).toISOString() });
    const afterFirst = calls.length;
    expect(admin.rpcs).toEqual([]); // no finish, no write: only the sync owns the stored state
    clock = T0 + 29_000;
    expect(await getMatchSummary(ROOM, { fetch, now })).toEqual({ error: "wait", waitUntil: new Date(T0 + 30_000).toISOString() });
    expect(await probeRoomConnection(ROOM, { fetch, now })).toMatchObject({ error: "wait" });
    expect(calls.length).toBe(afterFirst);
    answer = () => new Response(JSON.stringify(vehiclesBody), { status: 200, headers: { "content-type": "application/json" } });
    clock = T0 + 30_000;
    await getMatchSummary(ROOM, { fetch, now });
    expect(calls.length).toBe(afterFirst + 1);
  });

  it("a 429 met by Test holds the page too", async () => {
    answer = () => new Response("slow down", { status: 429, headers: { "retry-after": "20" } });
    expect(await probeRoomConnection(ROOM, { fetch, now })).toEqual({ provider: "samsara", error: "wait", waitUntil: new Date(T0 + 20_000).toISOString() });
    const n = calls.length;
    clock = T0 + 16_000;
    expect(await getMatchSummary(ROOM, { fetch, now })).toMatchObject({ error: "wait" });
    expect(calls.length).toBe(n);
  });

  it("a second Test inside 15 seconds makes no call", async () => {
    expect(await probeRoomConnection(ROOM, { fetch, now })).toMatchObject({ provider: "samsara", report: { vehicles: 3 } });
    const n = calls.length;
    expect(n).toBeGreaterThan(0);
    clock = T0 + 14_000;
    expect(await probeRoomConnection(ROOM, { fetch, now })).toEqual({ provider: "samsara", error: "test_cooldown" });
    expect(calls.length).toBe(n);
    clock = T0 + 15_000;
    await probeRoomConnection(ROOM, { fetch, now });
    expect(calls.length).toBeGreaterThan(n);
  });

  it("a Test right after the token is fixed calls the provider: clearing the room clears its Test mark (polish A, item 3)", async () => {
    readRoomToken.mockResolvedValueOnce(null);
    expect(await probeRoomConnection(ROOM, { fetch, now })).toMatchObject({ error: "no_token" });
    const n = calls.length;
    clock = T0 + 2_000;
    clearRoom(ROOM); // the save wrote a new token
    expect(await probeRoomConnection(ROOM, { fetch, now })).toMatchObject({ provider: "samsara", report: { vehicles: 3 } });
    expect(calls.length).toBeGreaterThan(n);
    // The rest stays: a second Test inside 15 s still rests.
    const m = calls.length;
    clock = T0 + 3_000;
    expect(await probeRoomConnection(ROOM, { fetch, now })).toEqual({ provider: "samsara", error: "test_cooldown" });
    expect(calls.length).toBe(m);
  });

  it("reports what it probed, so the report is stored only for that connection", async () => {
    expect(await probeRoomConnection(ROOM, { fetch, now })).toMatchObject({ probed: { provider: "samsara", baseUrl: "https://api.samsara.com" } });
  });

  it("holds nothing derived from the token or the request", async () => {
    answer = () =>
      new Response(JSON.stringify({ ...vehiclesBody, data: vehiclesBody.data.map((v) => ({ ...v, extra: `Bearer ${TOKEN}` })) }), { status: 200, headers: { "content-type": "application/json" } });
    await getMatchSummary(ROOM, { fetch, now });
    await probeRoomConnection(ROOM, { fetch, now });
    const snap = JSON.stringify(screenCacheSnapshot());
    expect(snap).toContain("Truck 1041");
    for (const bad of [TOKEN, "Bearer", "authorization", "api.samsara.com/fleet", "DO-NOT-LEAK"]) expect(snap).not.toContain(bad);
  });
});

// ── Fix round 2: no retry inside a request; a clear cannot be undone by a view in flight ──
describe("provider calls from the settings screen (fix round 2)", () => {
  const T0 = Date.parse("2026-11-14T20:00:00Z");
  let clock = T0;
  const now = () => new Date(clock);
  const ok = () => new Response(JSON.stringify(vehiclesBody), { status: 200, headers: { "content-type": "application/json" } });
  const altBody = { data: [{ id: "old-1", name: "Old account truck", vin: null }], pagination: { endCursor: "", hasNextPage: false } };
  const old = () => new Response(JSON.stringify(altBody), { status: 200, headers: { "content-type": "application/json" } });

  /** A fake provider whose answers the test releases by hand. */
  function manual() {
    const pending: { path: string; resolve: (r: Response) => void; reject: (e: unknown) => void }[] = [];
    const fetch = ((url: string | URL | Request) =>
      new Promise<Response>((resolve, reject) => pending.push({ path: new URL(String(url)).pathname, resolve, reject }))) as unknown as typeof globalThis.fetch;
    return { fetch, pending };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    resetScreenCache();
    clock = T0;
  });

  describe("ruling 1: a 429 is never retried inside the request", () => {
    it.each([
      ["Retry-After: 2", { "retry-after": "2" }],
      ["no Retry-After", {}],
      ["a negative Retry-After", { "retry-after": "-5" }],
      ["a garbage Retry-After", { "retry-after": "soon" }],
    ])("one provider call per request from the page and from Test (%s)", async (_what, headers) => {
      let calls = 0;
      const fetch = (async () => {
        calls += 1;
        return new Response("slow down", { status: 429, headers: headers as Record<string, string> });
      }) as unknown as typeof globalThis.fetch;
      expect(await getMatchSummary(ROOM, { fetch, now })).toMatchObject({ error: "wait" });
      expect(calls).toBe(1);
      resetScreenCache(); // drop the screen's hold so Test makes its own call
      expect(await probeRoomConnection(ROOM, { fetch, now })).toMatchObject({ error: "wait" });
      expect(calls).toBe(2);
    }, 15_000);
  });

  describe("ruling 2: a view in flight during a clear cannot put the old list back", () => {
    it("the next view after a token paste calls the provider again and never shows the old list as fresh", async () => {
      const p = manual();
      const inFlight = getMatchSummary(ROOM, { fetch: p.fetch, now }); // read the old token
      await tick();
      await tick();
      expect(p.pending).toHaveLength(1);
      clearRoom(ROOM); // the save wrote a new token
      p.pending[0].resolve(old()); // the old view completes after the clear
      const first = await inFlight;
      if ("error" in first) throw new Error(first.error);
      let calls = 0;
      const fetch = (async () => ((calls += 1), ok())) as unknown as typeof globalThis.fetch;
      const next = await getMatchSummary(ROOM, { fetch, now });
      expect(calls).toBe(1);
      if ("error" in next) throw new Error(next.error);
      expect(Object.keys(next.vehicleNames)).not.toContain("old-1");
      expect(JSON.stringify(screenCacheSnapshot())).not.toContain("Old account truck");
    });

    it("a clear while a shared call is in flight: a view after the clear does not join it", async () => {
      const p = manual();
      const a = getMatchSummary(ROOM, { fetch: p.fetch, now });
      await tick();
      await tick();
      clearRoom(ROOM);
      const b = getMatchSummary(ROOM, { fetch: p.fetch, now });
      await tick();
      await tick();
      expect(p.pending).toHaveLength(2); // b made its own call
      p.pending[0].resolve(old());
      p.pending[1].resolve(ok());
      await Promise.all([a, b]);
      expect(JSON.stringify(screenCacheSnapshot())).not.toContain("Old account truck");
      expect(JSON.stringify(screenCacheSnapshot())).toContain("Truck 1041");
    });
  });

  describe("ruling 3: shared calls, the Test mark, the 429's moment", () => {
    it("two simultaneous cold views of a room make one list walk", async () => {
      const p = manual();
      const a = getMatchSummary(ROOM, { fetch: p.fetch, now });
      const b = getMatchSummary(ROOM, { fetch: p.fetch, now });
      await tick();
      await tick();
      expect(p.pending).toHaveLength(1);
      p.pending[0].resolve(ok());
      const [ra, rb] = await Promise.all([a, b]);
      if ("error" in ra || "error" in rb) throw new Error("unexpected error");
      expect(ra.matched).toEqual(rb.matched);
    });

    it("a failure shared by two waiters is not cached and does not fail a later view", async () => {
      const p = manual();
      const a = getMatchSummary(ROOM, { fetch: p.fetch, now });
      const b = getMatchSummary(ROOM, { fetch: p.fetch, now });
      await tick();
      await tick();
      expect(p.pending).toHaveLength(1);
      p.pending[0].resolve(new Response("down", { status: 503 }));
      expect(await a).toEqual({ error: "unavailable" });
      expect(await b).toEqual({ error: "unavailable" });
      let calls = 0;
      const fetch = (async () => ((calls += 1), ok())) as unknown as typeof globalThis.fetch;
      const later = await getMatchSummary(ROOM, { fetch, now });
      expect(calls).toBe(1);
      expect("error" in later).toBe(false);
    });

    it("two simultaneous Tests of a room: one calls, the other gets the cooldown", async () => {
      let calls = 0;
      const fetch = (async () => ((calls += 1), ok())) as unknown as typeof globalThis.fetch;
      const [a, b] = await Promise.all([probeRoomConnection(ROOM, { fetch, now }), probeRoomConnection(ROOM, { fetch, now })]);
      const errors = [a, b].map((r) => ("error" in r ? r.error : "report"));
      expect(errors.sort()).toEqual(["report", "test_cooldown"]);
      expect(calls).toBe(3); // one Test's calls: vehicles, the snapshot probe, the clocks probe
    });

    it("a wait learned from a 429 is timed from the moment the 429 was met", async () => {
      let calls = 0;
      const fetch = (async () => {
        calls += 1;
        clock = T0 + 8_000; // the walk took 8 seconds before Samsara said 429
        return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
      }) as unknown as typeof globalThis.fetch;
      expect(await getMatchSummary(ROOM, { fetch, now })).toEqual({ error: "wait", waitUntil: new Date(T0 + 10_000).toISOString() });
      clock = T0 + 9_000;
      expect(await getMatchSummary(ROOM, { fetch, now })).toMatchObject({ error: "wait" });
      expect(calls).toBe(1);
    });

    it("the cache still holds the vehicle list only (token grep)", async () => {
      const fetch = (async () =>
        new Response(JSON.stringify({ ...vehiclesBody, data: vehiclesBody.data.map((v) => ({ ...v, extra: `Bearer ${TOKEN}` })) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as unknown as typeof globalThis.fetch;
      await Promise.all([getMatchSummary(ROOM, { fetch, now }), getMatchSummary(ROOM, { fetch, now })]);
      const snap = JSON.stringify(screenCacheSnapshot());
      expect(snap).toContain("Truck 1041");
      for (const bad of [TOKEN, "Bearer", "authorization", "DO-NOT-LEAK"]) expect(snap).not.toContain(bad);
    });
  });
});

describe("getTrailerMatchSummary", () => {
  const R1 = "bbbbbbbb-0000-4000-8000-000000000001";
  const R2 = "bbbbbbbb-0000-4000-8000-000000000002";
  const R3 = "bbbbbbbb-0000-4000-8000-000000000003";
  const RX = "bbbbbbbb-0000-4000-8000-0000000000ff";
  const RA = "bbbbbbbb-0000-4000-8000-0000000000aa";
  const trailerTables = (provider: "samsara" | "simulator" = "samsara") => ({
    ...tables(provider),
    trailers: [
      { id: R1, organization_id: ROOM, unit_number: "27730", archived_at: null },
      { id: R2, organization_id: ROOM, unit_number: "27731", archived_at: null },
      { id: R3, organization_id: ROOM, unit_number: "27845", archived_at: null },
      { id: RA, organization_id: ROOM, unit_number: "9001", archived_at: "2026-11-01T00:00:00Z" },
      { id: RX, organization_id: OTHER, unit_number: "9001", archived_at: null },
    ],
  });
  const body = (data: unknown[], hasNextPage = false) => new Response(JSON.stringify({ data, pagination: { endCursor: hasNextPage ? "c" : "", hasNextPage } }), { status: 200, headers: { "content-type": "application/json" } });
  const fetchOf = (data: unknown[], hasNextPage = false) => vi.fn(async () => body(data, hasNextPage)) as unknown as typeof globalThis.fetch & ReturnType<typeof vi.fn>;

  it("counts the room's linked trailers and says why each other one is not, reading only the room's live trailers", async () => {
    admin = fakeAdmin({ tables: trailerTables() });
    const fetch = fetchOf([
      { id: "s1", name: "Trailer 27845" },
      { id: "s2", name: "Yard spare 9001" },
      { id: "s3", name: "Pair 27730 27731" },
      { id: "s4", name: "Also 27845" },
    ]);
    const r = await getTrailerMatchSummary(ROOM, { fetch });
    if ("error" in r) throw new Error(`unexpected ${r.error}`);
    expect(r.total).toBe(4);
    expect(r.linked).toBe(0);
    expect(r.unlinked.map((u) => [u.name, u.reason])).toEqual([
      ["Trailer 27845", "shared_trailer"],
      ["Yard spare 9001", "no_trailer"],
      ["Pair 27730 27731", "several_trailers"],
      ["Also 27845", "shared_trailer"],
    ]);
    expect(r.units).toEqual({ [R1]: "27730", [R2]: "27731", [R3]: "27845" });
    const reads = admin.queries.filter((q) => q.table === "trailers");
    expect(reads.length).toBeGreaterThan(0);
    for (const q of reads) {
      expect(boundTo(q, ROOM)).toBe(true);
      expect(q.ops.some((o) => o.name === "is" && o.args[0] === "archived_at")).toBe(true);
    }
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });

  it("links one-to-one names and leaves the rest listed", async () => {
    admin = fakeAdmin({ tables: trailerTables() });
    const r = await getTrailerMatchSummary(ROOM, { fetch: fetchOf([{ id: "s1", name: "Trailer 27845" }, { id: "s2", name: "53 Reefer 27730" }, { id: "s3", name: "Spare 5" }]) });
    if ("error" in r) throw new Error(`unexpected ${r.error}`);
    expect({ provider: r.provider, total: r.total, linked: r.linked, unlinked: r.unlinked.map((u) => u.name) }).toEqual({ provider: "samsara", total: 3, linked: 2, unlinked: ["Spare 5"] });
  });

  it("shares one provider read between views within a minute", async () => {
    admin = fakeAdmin({ tables: trailerTables() });
    const fetch = fetchOf([{ id: "s1", name: "Trailer 27845" }]);
    await getTrailerMatchSummary(ROOM, { fetch });
    const calls = (fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    await getTrailerMatchSummary(ROOM, { fetch });
    expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls);
    clearRoom(ROOM);
    await getTrailerMatchSummary(ROOM, { fetch });
    expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBeGreaterThan(calls);
  });

  it("is an error, never a partial list, when the provider's list stops early", async () => {
    admin = fakeAdmin({ tables: trailerTables() });
    expect(await getTrailerMatchSummary(ROOM, { fetch: fetchOf([{ id: "s1", name: "Trailer 27845" }], true) })).toEqual({ error: "unavailable" });
  });

  it("answers the codes of the vehicle table: no connection, no token, a provider wait", async () => {
    admin = fakeAdmin({ tables: trailerTables() });
    expect(await getTrailerMatchSummary("33333333-3333-4333-8333-333333333333")).toEqual({ error: "not_configured" });
    readRoomToken.mockResolvedValueOnce(null);
    expect(await getTrailerMatchSummary(ROOM)).toEqual({ error: "no_token" });
    const t = trailerTables();
    t.telematics_connections[0] = { ...t.telematics_connections[0], last_error_code: "rate_limited", retry_after: "2099-01-01T00:00:00.000Z" } as never;
    admin = fakeAdmin({ tables: t });
    expect(await getTrailerMatchSummary(ROOM)).toEqual({ error: "wait", waitUntil: "2099-01-01T00:00:00.000Z" });
  });

  it("is empty for a driver without trailers", async () => {
    admin = fakeAdmin({ tables: trailerTables("simulator") });
    driverOverride.noTrailers = true;
    expect(await getTrailerMatchSummary(ROOM)).toMatchObject({ provider: "simulator", total: 0, linked: 0, unlinked: [] });
  });

  it("links simulator trailers by their sim id", async () => {
    const t = trailerTables("simulator");
    admin = fakeAdmin({ tables: t });
    const r = await getTrailerMatchSummary(ROOM);
    if ("error" in r) throw new Error(`unexpected ${r.error}`);
    expect(r.provider).toBe("simulator");
    expect(r.total).toBe(2);
    expect(r.linked).toBe(2);
    expect(r.unlinked).toEqual([]);
  });
});
