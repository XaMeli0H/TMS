// Fix round 1, ruling 1: the settings screen's in-process bounds on provider
// calls. A vehicle list is held 60 s per room, provider and base URL; a 429
// met by the screen holds that key until its Retry-After; Test rests 15 s per
// room. One room's entries never serve another room.
import {
  cacheKey,
  clearRoom,
  heldVehicles,
  holdScreen,
  markTest,
  putVehicles,
  resetScreenCache,
  roomGeneration,
  sharedVehicles,
  screenCacheSnapshot,
  screenWaitUntil,
  testCooldownLeft,
  TEST_COOLDOWN_MS,
  VEHICLE_TTL_MS,
} from "./screen-cache";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const V = [{ externalId: "v-1", name: "Truck 1041", vin: null, plate: null }];
const T0 = Date.parse("2026-11-14T20:00:00Z");

beforeEach(() => resetScreenCache());

describe("screen cache", () => {
  it("holds a vehicle list for 60 seconds, as fresh; after that only as stale", () => {
    expect(VEHICLE_TTL_MS).toBe(60_000);
    const k = cacheKey(A, "samsara", "https://api.samsara.com");
    putVehicles(k, V, T0, 0);
    expect(heldVehicles(k, T0 + 59_999)).toEqual({ vehicles: V, fresh: true, at: T0 });
    expect(heldVehicles(k, T0 + 60_000)).toEqual({ vehicles: V, fresh: false, at: T0 });
  });

  it("keys by room, provider and base URL: another room or region is never served", () => {
    putVehicles(cacheKey(A, "samsara", "https://api.samsara.com"), V, T0, 0);
    expect(heldVehicles(cacheKey(B, "samsara", "https://api.samsara.com"), T0)).toBeNull();
    expect(heldVehicles(cacheKey(A, "samsara", "https://api.eu.samsara.com"), T0)).toBeNull();
    expect(heldVehicles(cacheKey(A, "simulator", null), T0)).toBeNull();
  });

  it("clearRoom drops that room's lists only", () => {
    putVehicles(cacheKey(A, "samsara", "https://api.samsara.com"), V, T0, 0);
    putVehicles(cacheKey(A, "samsara", "https://api.eu.samsara.com"), V, T0, 0);
    putVehicles(cacheKey(B, "samsara", "https://api.samsara.com"), V, T0, 0);
    clearRoom(A);
    expect(heldVehicles(cacheKey(A, "samsara", "https://api.samsara.com"), T0)).toBeNull();
    expect(heldVehicles(cacheKey(A, "samsara", "https://api.eu.samsara.com"), T0)).toBeNull();
    expect(heldVehicles(cacheKey(B, "samsara", "https://api.samsara.com"), T0)).not.toBeNull();
  });

  it("a 429's wait holds the key until it passes, and only that key", () => {
    const k = cacheKey(A, "samsara", "https://api.samsara.com");
    holdScreen(k, T0 + 30_000);
    expect(screenWaitUntil(k, T0 + 29_999)).toBe(T0 + 30_000);
    expect(screenWaitUntil(k, T0 + 30_000)).toBeNull();
    expect(screenWaitUntil(cacheKey(B, "samsara", "https://api.samsara.com"), T0)).toBeNull();
  });

  it("Test rests 15 seconds per room", () => {
    expect(TEST_COOLDOWN_MS).toBe(15_000);
    markTest(A, T0);
    expect(testCooldownLeft(A, T0 + 14_999)).toBe(1);
    expect(testCooldownLeft(A, T0 + 15_000)).toBe(0);
    expect(testCooldownLeft(B, T0 + 1)).toBe(0);
  });

  it("clearRoom drops that room's Test mark only; the 429 waits stay (polish A, item 3)", () => {
    const k = cacheKey(A, "samsara", "https://api.samsara.com");
    markTest(A, T0);
    markTest(B, T0);
    holdScreen(k, T0 + 30_000);
    clearRoom(A);
    expect(testCooldownLeft(A, T0 + 1)).toBe(0);
    expect(testCooldownLeft(B, T0 + 1)).toBe(TEST_COOLDOWN_MS - 1);
    expect(screenWaitUntil(k, T0 + 1)).toBe(T0 + 30_000);
  });

  it("stores only the vehicle fields, copied (nothing else the provider sent)", () => {
    const k = cacheKey(A, "samsara", "https://api.samsara.com");
    const odd = [{ externalId: "v-1", name: "n", vin: null, plate: null, extra: "Bearer secret-token" }];
    putVehicles(k, odd, T0, 0);
    odd[0].name = "changed later";
    expect(heldVehicles(k, T0)?.vehicles).toEqual([{ externalId: "v-1", name: "n", vin: null, plate: null }]);
    expect(JSON.stringify(screenCacheSnapshot())).not.toMatch(/secret-token|Bearer/);
  });
});

describe("screen cache generations and shared calls (fix round 2)", () => {
  it("a list from before a clear is not stored", () => {
    const k = cacheKey(A, "samsara", "https://api.samsara.com");
    const gen = roomGeneration(A);
    clearRoom(A);
    putVehicles(k, V, T0, gen);
    expect(heldVehicles(k, T0)).toBeNull();
    putVehicles(k, V, T0, roomGeneration(A));
    expect(heldVehicles(k, T0)).not.toBeNull();
    expect(roomGeneration(B)).toBe(0);
  });

  it("shares one call per key and generation; a failure reaches every waiter and is not stored", async () => {
    const k = cacheKey(A, "samsara", "https://api.samsara.com");
    let release!: (v: typeof V) => void;
    let fail!: (e: unknown) => void;
    const load = vi.fn(() => new Promise<typeof V>((res, rej) => ((release = res), (fail = rej))));
    const a = sharedVehicles(k, 0, load, () => T0);
    const b = sharedVehicles(k, 0, load, () => T0);
    expect(load).toHaveBeenCalledTimes(1);
    fail(new Error("down"));
    await expect(a).rejects.toThrow("down");
    await expect(b).rejects.toThrow("down");
    expect(heldVehicles(k, T0)).toBeNull();
    const c = sharedVehicles(k, 0, load, () => T0);
    expect(load).toHaveBeenCalledTimes(2);
    release(V);
    await c;
    expect(heldVehicles(k, T0)?.vehicles).toEqual(V);
  });
});
