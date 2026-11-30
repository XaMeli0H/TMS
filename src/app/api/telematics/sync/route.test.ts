// @vitest-environment node
// The cron route: shared-secret check, status codes, and what the response
// may carry. The sweep is mocked; one test runs the real sweep against a fake
// client and a fake provider that echoes the (fake) token back.
import { cronSecretMatches } from "@/lib/telematics/cron-auth";
import { syncAllRooms } from "@/lib/telematics/sync-server";
import type { RoomSyncResult } from "@/lib/telematics/sync-core";
import * as route from "./route";

const sweep = vi.hoisted(() => ({ impl: null as null | (() => Promise<RoomSyncResult[]>) }));
vi.mock("@/lib/telematics/sync-server", () => ({
  syncAllRooms: vi.fn(() => (sweep.impl ? sweep.impl() : Promise.resolve([]))),
  syncRoomNow: vi.fn(),
}));

const URL_ = "http://localhost:3200/api/telematics/sync";
const SECRET = "fake-cron-secret-for-tests-0001";
const post = (headers: Record<string, string> = {}) => route.POST(new Request(URL_, { method: "POST", headers }));

const original = process.env.CRON_SECRET;
beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  sweep.impl = null;
  vi.mocked(syncAllRooms).mockClear();
});
afterAll(() => {
  if (original === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = original;
});

describe("cronSecretMatches", () => {
  it("accepts exactly Bearer <secret>", () => {
    expect(cronSecretMatches("Bearer s3cret", "s3cret")).toBe(true);
    expect(cronSecretMatches("Bearer s3cre", "s3cret")).toBe(false);
    expect(cronSecretMatches(null, "s3cret")).toBe(false);
    expect(cronSecretMatches("Bearer ", "")).toBe(false);
  });
  it("refuses near misses and an unset secret", () => {
    for (const h of ["s3cret", "bearer s3cret", "Bearer  s3cret", "Bearer s3cret ", "Basic s3cret", "Bearer s3cretx", ""]) {
      expect(cronSecretMatches(h, "s3cret"), h).toBe(false);
    }
    expect(cronSecretMatches("Bearer undefined", undefined)).toBe(false);
    expect(cronSecretMatches("Bearer    ", "   ")).toBe(false);
  });
});

describe("GET /api/telematics/sync (Vercel Cron, fix round 1 ruling 2)", () => {
  const get = (headers: Record<string, string> = {}) => route.GET(new Request(URL_, { method: "GET", headers }));

  it("runs the sweep with the right secret, no-store", async () => {
    sweep.impl = async () => [{ organizationId: "r1", ok: true, positions: 1, clocks: 0 }];
    const res = await get({ authorization: `Bearer ${SECRET}` });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ rooms: [{ organizationId: "r1", ok: true, positions: 1, clocks: 0 }] });
    expect(syncAllRooms).toHaveBeenCalledTimes(1);
  });

  it("answers 401 to a wrong secret and to none, 503 while the secret is unset, and never runs the sweep", async () => {
    for (const headers of [{}, { authorization: "Bearer nope" }] as Record<string, string>[]) {
      const res = await get(headers);
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    delete process.env.CRON_SECRET;
    const unset = await get({ authorization: `Bearer ${SECRET}` });
    expect(unset.status).toBe(503);
    expect(unset.headers.get("cache-control")).toBe("no-store");
    expect(syncAllRooms).not.toHaveBeenCalled();
  });
});

describe("POST /api/telematics/sync", () => {
  it("exports only POST and its segment config", () => {
    expect(Object.keys(route).sort()).toEqual(["GET", "POST", "dynamic", "maxDuration"]);
    // Vercel Cron calls with GET; the script and a manual trigger POST: one guarded handler.
    expect(route.GET).toBe(route.POST);
    expect(route.dynamic).toBe("force-dynamic");
    expect(route.maxDuration).toBe(60);
  });

  it("answers 401 without the header and with a wrong one, and never runs the sweep", async () => {
    const cases: Record<string, string>[] = [{}, { authorization: "Bearer wrong" }, { authorization: SECRET }, { authorization: `Bearer ${SECRET}x` }];
    for (const headers of cases) {
      const res = await post(headers);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(syncAllRooms).not.toHaveBeenCalled();
  });

  it("answers 503 when CRON_SECRET is unset or blank", async () => {
    for (const v of [undefined, "", "   "]) {
      if (v === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = v;
      const res = await post({ authorization: `Bearer ${v ?? "undefined"}` });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "not_configured" });
    }
    expect(syncAllRooms).not.toHaveBeenCalled();
  });

  it("ignores a session cookie without the header", async () => {
    const res = await post({ cookie: "sb-127-auth-token=base64-eyJhbGciOi.fake.session" });
    expect(res.status).toBe(401);
    expect(syncAllRooms).not.toHaveBeenCalled();
  });

  it("runs the sweep with the right secret and returns room ids and codes only", async () => {
    sweep.impl = async () =>
      [
        { organizationId: "r1", ok: true, positions: 3, clocks: 2, rejected: { future: 0, invalid: 1, unmatched: 0 } },
        { organizationId: "r2", ok: false, positions: 0, clocks: 0, code: "auth" },
        { organizationId: "r3", ok: false, skipped: "budget", positions: 0, clocks: 0 },
        // Anything else a result might carry by mistake is not passed on.
        { organizationId: "r4", ok: false, positions: 0, clocks: 0, code: "internal", message: "leak", name: "Room four" } as RoomSyncResult,
      ] as RoomSyncResult[];
    const res = await post({ authorization: `Bearer ${SECRET}` });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      rooms: [
        { organizationId: "r1", ok: true, positions: 3, clocks: 2, rejected: { future: 0, invalid: 1, unmatched: 0 } },
        { organizationId: "r2", ok: false, positions: 0, clocks: 0, code: "auth" },
        { organizationId: "r3", ok: false, skipped: "budget", positions: 0, clocks: 0 },
        { organizationId: "r4", ok: false, positions: 0, clocks: 0, code: "internal" },
      ],
    });
    expect(syncAllRooms).toHaveBeenCalledTimes(1);
  });

  it("passes the vitals count, its skip code and its reject counts, and nothing else of them", async () => {
    sweep.impl = async () =>
      [
        { organizationId: "r1", ok: true, positions: 1, clocks: 1, vitals: 2, rejectedVitals: { future: 0, invalid: 1, unmatched: 3, extra: 9 } },
        { organizationId: "r2", ok: true, positions: 1, clocks: 1, vitals: 0, vitalsSkipped: "budget" },
      ] as unknown as RoomSyncResult[];
    const res = await post({ authorization: `Bearer ${SECRET}` });
    expect(await res.json()).toEqual({
      rooms: [
        { organizationId: "r1", ok: true, positions: 1, clocks: 1, vitals: 2, rejectedVitals: { future: 0, invalid: 1, unmatched: 3 } },
        { organizationId: "r2", ok: true, positions: 1, clocks: 1, vitals: 0, vitalsSkipped: "budget" },
      ],
    });
  });

  it("passes the trailer count, its skip code, the dropped count and its reject counts, and nothing else of them", async () => {
    sweep.impl = async () =>
      [
        { organizationId: "r1", ok: true, positions: 1, clocks: 1, trailers: 2, trailersDropped: 1, rejectedTrailers: { future: 0, invalid: 1, unmatched: 3, extra: 9 } },
        { organizationId: "r2", ok: true, positions: 1, clocks: 1, trailers: 0, trailersSkipped: "licence" },
      ] as unknown as RoomSyncResult[];
    const res = await post({ authorization: `Bearer ${SECRET}` });
    expect(await res.json()).toEqual({
      rooms: [
        { organizationId: "r1", ok: true, positions: 1, clocks: 1, trailers: 2, trailersDropped: 1, rejectedTrailers: { future: 0, invalid: 1, unmatched: 3 } },
        { organizationId: "r2", ok: true, positions: 1, clocks: 1, trailers: 0, trailersSkipped: "licence" },
      ],
    });
  });

  it("passes the still count, its skip code and its reject counts, and nothing else of them", async () => {
    sweep.impl = async () =>
      [
        { organizationId: "r1", ok: true, positions: 1, clocks: 1, stills: 2, rejectedStills: { future: 0, invalid: 1, unmatched: 3, expired: 2, url: "https://secret.invalid" } },
        { organizationId: "r2", ok: true, positions: 1, clocks: 1, stills: 0, stillsSkipped: "licence" },
      ] as unknown as RoomSyncResult[];
    const res = await post({ authorization: `Bearer ${SECRET}` });
    expect(await res.json()).toEqual({
      rooms: [
        { organizationId: "r1", ok: true, positions: 1, clocks: 1, stills: 2, rejectedStills: { future: 0, invalid: 1, unmatched: 3, expired: 2 } },
        { organizationId: "r2", ok: true, positions: 1, clocks: 1, stills: 0, stillsSkipped: "licence" },
      ],
    });
  });

  it("answers 500 with a code, never the error's text, when the sweep throws", async () => {
    sweep.impl = async () => {
      throw new Error(`database said something with ${SECRET}`);
    };
    const res = await post({ authorization: `Bearer ${SECRET}` });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "internal" });
    expect(text).not.toContain(SECRET);
  });

  it("never puts the provider token in the response, the stored error or a log line (ruling 3)", async () => {
    const { fakeAdmin } = await import("@/lib/telematics/testing/fake-admin");
    const { runSweep } = await import("@/lib/telematics/sync-core");
    const ORG = "00000000-0000-4000-8000-0000000000aa";
    const TOKEN = "samsara-fake-token-DO-NOT-LEAK-0001";
    const d = fakeAdmin({
      tables: {
        telematics_connections: [{ organization_id: ORG, provider: "samsara", config: {}, feed_cursor: null, is_enabled: true }],
        trucks: [],
        drivers: [],
        equipment_assignments: [],
      },
      rpc: (fn) => {
        if (fn === "telematics_enabled_rooms") return { data: [ORG], error: null };
        if (fn === "claim_telematics_sync") return { data: "c1a1a000-0000-4000-8000-0000000000aa", error: null };
        if (fn === "finish_telematics_sync") return { data: true, error: null };
        if (fn === "get_room_secret") return { data: TOKEN, error: null };
        return { data: null, error: null };
      },
    });
    // The provider echoes the token in its error body.
    const echo = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).Authorization;
      return new Response(`{"message":"token ${auth} is not valid"}`, { status: 401 });
    });
    sweep.impl = () => runSweep(d.client, { fetch: echo as unknown as typeof fetch });
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    try {
      const res = await post({ authorization: `Bearer ${SECRET}` });
      const text = await res.text();
      expect(echo).toHaveBeenCalled();
      expect(JSON.parse(text)).toEqual({ rooms: [{ organizationId: ORG, ok: false, positions: 0, clocks: 0, code: "auth" }] });
      const finish = d.calls("finish_telematics_sync");
      expect(finish).toHaveLength(1);
      const stored = JSON.stringify(finish);
      const logged = JSON.stringify(spies.map((s) => s.mock.calls));
      for (const out of [text, stored, logged]) {
        expect(out).not.toContain(TOKEN);
        expect(out).not.toContain(SECRET);
      }
      expect(finish[0].p_error).toBe("Samsara did not accept the token. Create a new read-only API token and paste it here.");
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
