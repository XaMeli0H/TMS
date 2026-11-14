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
vi.mock("./world", () => ({
  loadSimWorld: async () => ({
    trucks: [
      { id: T1, unit_number: "1041", vin: null },
      { id: T2, unit_number: "1042", vin: null },
    ],
    drivers: [],
    loads: [],
    lastDrops: {},
  }),
}));

import { getMatchSummary, getTelematicsSettings, probeRoomConnection, readSyncGate } from "./queries";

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
  admin = fakeAdmin({ tables: tables("samsara") });
  userRows = [];
  userEqs.length = 0;
  hasRoomToken.mockReset();
  readRoomToken.mockReset();
  readRoomToken.mockResolvedValue(TOKEN);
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
    expect(await probeRoomConnection(ROOM)).toEqual({ provider: "simulator", report: { vehicles: 2, gps: "available", hos: "available" } });
  });
  it("reports a Samsara refusal as a code", async () => {
    const fetch = vi.fn(async () => new Response("no", { status: 401 }));
    expect(await probeRoomConnection(ROOM, { fetch: fetch as unknown as typeof globalThis.fetch })).toEqual({ provider: "samsara", error: "auth" });
  });
});

describe("readSyncGate", () => {
  it("reads the room's gate columns only for the room", async () => {
    expect(await readSyncGate(ROOM)).toMatchObject({ is_enabled: true, last_error_code: null });
    expect(admin.queries.every((q) => boundTo(q, ROOM))).toBe(true);
  });
});
