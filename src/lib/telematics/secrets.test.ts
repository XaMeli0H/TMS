// The server-only wrapper: a yes/no question about the token never decrypts it.
import { fakeAdmin } from "./testing/fake-admin";

const fake = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("./testing/fake-admin").fakeAdmin> }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fake.current!.client }));

import { hasRoomToken, restartPositionsFeed, saveCapabilities } from "./secrets";

const ORG = "00000000-0000-4000-8000-0000000000aa";

describe("secrets.hasRoomToken", () => {
  it("asks has_room_secret and never get_room_secret (fix round 1)", async () => {
    fake.current = fakeAdmin({ rpc: (fn) => (fn === "has_room_secret" ? { data: true, error: null } : { data: "fake-token-never-read", error: null }) });
    expect(await hasRoomToken(ORG)).toBe(true);
    expect(fake.current.rpcs).toEqual([{ fn: "has_room_secret", args: { p_org: ORG, p_name: "samsara_token" } }]);
  });
});

describe("secrets.saveCapabilities (fix round 1, ruling 5)", () => {
  /** A recording update builder: the chain's filters, and a count of 0 rows. */
  function recorder() {
    const ops: [string, ...unknown[]][] = [];
    const b: Record<string, unknown> = {};
    for (const m of ["update", "eq", "is", "select"]) b[m] = (...a: unknown[]) => (ops.push([m, ...a]), b);
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    return { client: { from: (t: string) => (ops.push(["from", t]), b) }, ops };
  }
  const report = { vehicles: 3, gps: "available" as const, hos: "available" as const };

  it("writes only onto the probed provider and base URL; zero rows is not an error", async () => {
    const r = recorder();
    fake.current = { client: r.client } as never;
    await expect(saveCapabilities(ORG, report, { provider: "samsara", baseUrl: "https://api.eu.samsara.com" })).resolves.toBeUndefined();
    expect(r.ops).toEqual([
      ["from", "telematics_connections"],
      ["update", { capabilities: report }],
      ["eq", "organization_id", ORG],
      ["eq", "provider", "samsara"],
      ["eq", "config->>baseUrl", "https://api.eu.samsara.com"],
    ]);
  });

  it("a probe without a base URL (the simulator) requires none stored", async () => {
    const r = recorder();
    fake.current = { client: r.client } as never;
    await saveCapabilities(ORG, report, { provider: "simulator", baseUrl: null });
    expect(r.ops.slice(3)).toEqual([
      ["eq", "provider", "simulator"],
      ["is", "config->>baseUrl", null],
    ]);
  });
});

describe("secrets.restartPositionsFeed", () => {
  function recorder(error: { message: string } | null = null) {
    const ops: [string, ...unknown[]][] = [];
    const b: Record<string, unknown> = {};
    for (const m of ["update", "eq"]) b[m] = (...a: unknown[]) => (ops.push([m, ...a]), b);
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error }).then(ok);
    return { client: { from: (t: string) => (ops.push(["from", t]), b), rpc: () => ops.push(["rpc"]) }, ops };
  }

  it("clears only the room's feed cursor and running claim; no reset, no delete of positions or hours", async () => {
    const r = recorder();
    fake.current = { client: r.client } as never;
    await expect(restartPositionsFeed(ORG)).resolves.toBeUndefined();
    expect(r.ops).toEqual([
      ["from", "telematics_connections"],
      ["update", { feed_cursor: null, sync_claim: null, sync_started_at: null }],
      ["eq", "organization_id", ORG],
    ]);
  });

  it("throws a fixed message on a failed write", async () => {
    fake.current = { client: recorder({ message: "boom" }).client } as never;
    await expect(restartPositionsFeed(ORG)).rejects.toThrow("feed_restart_failed");
  });
});
