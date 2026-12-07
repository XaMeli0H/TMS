// @vitest-environment node
// The notifications cron route: the shared secret, status codes, and that the
// response carries ids, counts and codes only.
import { sweepAllRooms, type RoomSweepResult } from "@/lib/notifications/server";
import * as route from "./route";

const sweep = vi.hoisted(() => ({ impl: null as null | (() => Promise<RoomSweepResult[]>) }));
vi.mock("@/lib/notifications/server", () => ({
  sweepAllRooms: vi.fn(() => (sweep.impl ? sweep.impl() : Promise.resolve([]))),
}));

const URL_ = "http://localhost:3200/api/notifications/sweep";
const SECRET = "fake-cron-secret-for-tests-0002";
const call = (method: "GET" | "POST", headers: Record<string, string> = {}) => route[method](new Request(URL_, { method, headers }));

const original = process.env.CRON_SECRET;
beforeEach(() => {
  process.env.CRON_SECRET = SECRET;
  sweep.impl = null;
  vi.mocked(sweepAllRooms).mockClear();
});
afterAll(() => {
  if (original === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = original;
});

describe("/api/notifications/sweep", () => {
  it("runs the sweep with the right secret on GET and POST, no-store, counts only", async () => {
    sweep.impl = async () => [
      { organizationId: "r1", ok: true, skipped: false, created: 2, pushed: 1, resolved: 0, archived: 0, secret: "x" } as RoomSweepResult,
      { organizationId: "r2", ok: false, code: "sweep_failed" },
    ];
    for (const m of ["GET", "POST"] as const) {
      const res = await call(m, { authorization: `Bearer ${SECRET}` });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({
        rooms: [
          { organizationId: "r1", ok: true, created: 2, pushed: 1, resolved: 0, archived: 0 },
          { organizationId: "r2", ok: false, code: "sweep_failed", created: 0, pushed: 0, resolved: 0, archived: 0 },
        ],
      });
    }
  });

  it("401 without the secret, 503 when unset, 500 on a throw; never runs the sweep unauthorised", async () => {
    expect((await call("POST")).status).toBe(401);
    expect((await call("POST", { authorization: "Bearer nope" })).status).toBe(401);
    process.env.CRON_SECRET = " ";
    expect((await call("POST", { authorization: "Bearer  " })).status).toBe(503);
    expect(sweepAllRooms).not.toHaveBeenCalled();
    process.env.CRON_SECRET = SECRET;
    sweep.impl = async () => {
      throw new Error("db password in message");
    };
    const res = await call("POST", { authorization: `Bearer ${SECRET}` });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
  });
});
