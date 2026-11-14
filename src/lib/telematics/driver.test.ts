import { createDriver, type DriverContext, type SimWorld } from "./driver";
import { TelematicsError } from "./errors";
import { PROVIDERS } from "./types";

const EMPTY_WORLD: SimWorld = { trucks: [], drivers: [], loads: [], lastDrops: {} };

describe("createDriver", () => {
  it("refuses Samsara without a token", () => {
    expect(() => createDriver({ provider: "samsara", config: {} }, { token: null })).toThrow(TelematicsError);
    expect(() => createDriver({ provider: "samsara", config: {} }, { token: "   " })).toThrow(
      expect.objectContaining({ kind: "auth" }),
    );
  });

  it("builds the simulator with HOS clocks", () => {
    expect(createDriver({ provider: "simulator", config: {} }, { token: null, world: EMPTY_WORLD }).getHosClocks).toBeTypeOf(
      "function",
    );
  });

  it("refuses an unknown provider", () => {
    expect(() => createDriver({ provider: "geotab" as never, config: {} }, { token: "t" })).toThrow(
      expect.objectContaining({ kind: "unavailable" }),
    );
  });
});

describe("DriverContext.retryRateLimit (polish A, item 4)", () => {
  const rateLimited = () => vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "2", "content-type": "application/json" } }));

  it("is a declared option: false reports a 429 at once, with one call", async () => {
    const fetch = rateLimited();
    const sleep = vi.fn(async () => undefined);
    const ctx: DriverContext = { token: "fake-token-0004", fetch: fetch as unknown as typeof globalThis.fetch, sleep, retryRateLimit: false };
    await expect(createDriver({ provider: "samsara", config: {} }, ctx).listVehicles()).rejects.toMatchObject({ kind: "rate_limited" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("left out (as the sync does), a short 429 is waited out and retried once", async () => {
    const fetch = rateLimited();
    const sleep = vi.fn(async () => undefined);
    const ctx: DriverContext = { token: "fake-token-0004", fetch: fetch as unknown as typeof globalThis.fetch, sleep };
    await expect(createDriver({ provider: "samsara", config: {} }, ctx).listVehicles()).rejects.toMatchObject({ kind: "rate_limited" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("PROVIDERS", () => {
  it("lists Samsara and the simulator", () => {
    expect(PROVIDERS).toEqual([
      { value: "samsara", label: "Samsara" },
      { value: "simulator", label: "Simulator" },
    ]);
  });
});
