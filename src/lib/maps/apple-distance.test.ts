// @vitest-environment node
// Road miles from Apple through a fake fetch only (no network): token
// exchange and expiry, batching, the host allow-list, timeouts and the
// budget, every failure as null, plausibility, the cache (TTL, negative TTL,
// LRU bound), the per-call cap, 429 back-off, "not configured" and the
// warning line.
import { generateKeyPairSync } from "node:crypto";
import { greatCircleMiles } from "@/lib/dispatch/distance";
import {
  APPLE_MAPS_HOSTS,
  CACHE_MAX,
  CACHE_TTL_MS,
  isAppleUrl,
  MAX_DESTINATIONS,
  NEGATIVE_TTL_MS,
  PER_DESTINATION,
  plausibleMiles,
  REUSE_RADIUS_MI,
  scaledHit,
  resetRoadMilesState,
  roadEtaEnabled,
  roadEtaMode,
  roadMiles,
  roadMilesCacheSize,
  type RoadMilesOptions,
  type RoadPair,
} from "./apple-distance";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const ENV = { APPLE_MAPS_TEAM_ID: "TEAM000001", APPLE_MAPS_KEY_ID: "KEY0000001", APPLE_MAPS_PRIVATE_KEY: PEM };

const M_PER_MI = 1609.344;
type Call = { url: URL; auth: string | null; init: RequestInit };

/** A fake Apple: answers /v1/token and /v1/etas; etas are the great circle × `factor`. */
function fakeApple(opts: {
  factor?: number;
  token?: (n: number) => Response | Promise<Response>;
  etas?: (u: URL, n: number) => Response | Promise<Response>;
  expiresIn?: number;
} = {}) {
  const calls: Call[] = [];
  let tokens = 0;
  let etaCalls = 0;
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, auth: new Headers(init.headers).get("authorization"), init });
    if (url.pathname === "/v1/token") {
      tokens++;
      if (opts.token) return opts.token(tokens);
      return Response.json({ accessToken: `access-${tokens}`, expiresInSeconds: opts.expiresIn ?? 1800 });
    }
    etaCalls++;
    if (opts.etas) return opts.etas(url, etaCalls);
    const [olat, olng] = url.searchParams.get("origin")!.split(",").map(Number);
    const etas = url.searchParams
      .get("destinations")!
      .split("|")
      .map((d) => {
        const [lat, lng] = d.split(",").map(Number);
        const mi = greatCircleMiles({ lat: olat, lng: olng }, { lat, lng }) * (opts.factor ?? 1.25);
        return { destination: { latitude: lat, longitude: lng }, transportType: "AUTOMOBILE", distanceMeters: Math.round(mi * M_PER_MI), expectedTravelTimeSeconds: 1, staticTravelTimeSeconds: 1 };
      });
    return Response.json({ etas });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls, etaCalls: () => calls.filter((c) => c.url.pathname === "/v1/etas") };
}

let clock = 1_800_000_000_000;
const now = () => clock;
const warn = vi.fn();
const opts = (f: ReturnType<typeof fakeApple>, over: Partial<RoadMilesOptions> = {}): RoadMilesOptions => ({ fetch: f.fetch, now, env: ENV, warn, ...over });

const CHICAGO = { lat: 41.8781, lng: -87.6298 };
const pair = (k: number, from = CHICAGO): RoadPair => ({ from, to: { lat: 39 + k * 0.01, lng: -86 - k * 0.01 } });

beforeEach(() => {
  resetRoadMilesState();
  clock = 1_800_000_000_000;
  warn.mockReset();
});

describe("configuration", () => {
  it("makes no call when Apple is not configured or road estimates are off", async () => {
    const f = fakeApple();
    expect(await roadMiles([pair(1)], opts(f, { env: {} }))).toEqual([null]);
    expect(await roadMiles([pair(1)], opts(f, { env: { ...ENV, APPLE_MAPS_PRIVATE_KEY: "nope" } }))).toEqual([null]);
    expect(await roadMiles([pair(1)], opts(f, { env: { ...ENV, TMS_ROAD_ETA: "off" } }))).toEqual([null]);
    expect(await roadMiles([pair(1)], opts(f, { env: { ...ENV, TMS_ROAD_ETA: "maybe" } }))).toEqual([null]);
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("reads TMS_ROAD_ETA: apple by default, off otherwise", () => {
    expect(roadEtaMode({})).toBe("apple");
    expect(roadEtaMode({ TMS_ROAD_ETA: " Apple " })).toBe("apple");
    expect(roadEtaMode({ TMS_ROAD_ETA: "off" })).toBe("off");
    expect(roadEtaEnabled(ENV)).toBe(true);
    expect(roadEtaEnabled({ ...ENV, TMS_ROAD_ETA: "off" })).toBe(false);
    // No site address needed for the server token.
    expect(roadEtaEnabled({ ...ENV, NEXT_PUBLIC_SITE_URL: undefined })).toBe(true);
  });

  it("an empty list costs nothing", async () => {
    const f = fakeApple();
    expect(await roadMiles([], opts(f))).toEqual([]);
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

describe("token exchange", () => {
  it("trades a server_api token for an access token and uses it on /v1/etas", async () => {
    const f = fakeApple();
    const [mi] = await roadMiles([pair(1)], opts(f));
    expect(mi).toBeGreaterThan(0);
    const [tok, eta] = f.calls;
    expect(tok.url.href).toBe("https://maps-api.apple.com/v1/token");
    const jwt = tok.auth!.replace(/^Bearer /, "");
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    expect(claims).toEqual({ iss: "TEAM000001", iat: clock / 1000, exp: clock / 1000 + 1800, scope: "server_api" });
    expect(eta.auth).toBe("Bearer access-1");
    expect(eta.url.searchParams.get("transportType")).toBe("Automobile");
    expect(eta.init.redirect).toBe("error");
  });

  it("caches the access token until a minute before it expires", async () => {
    const f = fakeApple({ expiresIn: 1800 });
    await roadMiles([pair(1)], opts(f));
    clock += 1800_000 - 61_000;
    await roadMiles([pair(2)], opts(f));
    expect(f.calls.filter((c) => c.url.pathname === "/v1/token")).toHaveLength(1);
    clock += 2_000;
    await roadMiles([pair(3)], opts(f));
    expect(f.calls.filter((c) => c.url.pathname === "/v1/token")).toHaveLength(2);
    expect(f.etaCalls().at(-1)!.auth).toBe("Bearer access-2");
  });

  it("a refused or malformed token answer is null for every pair, never an exception", async () => {
    for (const token of [() => new Response("no", { status: 401 }), () => Response.json({ accessToken: "" }), () => new Response("{", { status: 200 }), () => Promise.reject(new Error("down"))]) {
      resetRoadMilesState();
      const f = fakeApple({ token });
      expect(await roadMiles([pair(1), pair(2)], opts(f))).toEqual([null, null]);
      expect(f.etaCalls()).toHaveLength(0);
    }
  });

  it("drops the access token after a 401 from /v1/etas", async () => {
    const f = fakeApple({ etas: (u, n) => (n === 1 ? new Response("", { status: 401 }) : Response.json({ etas: [{ distanceMeters: 1 }] })) });
    expect(await roadMiles([pair(1)], opts(f))).toEqual([null]);
    await roadMiles([pair(2)], opts(f));
    expect(f.calls.filter((c) => c.url.pathname === "/v1/token")).toHaveLength(2);
  });
});

describe("batching", () => {
  it("groups destinations per rounded origin, at most 10 per call, and rounds what it sends", async () => {
    const f = fakeApple();
    const other = { lat: 33.7490123, lng: -84.3879987 };
    const pairs = [...Array.from({ length: 23 }, (_, k) => pair(k)), pair(1, other), pair(1, { lat: CHICAGO.lat + 0.001, lng: CHICAGO.lng })];
    const out = await roadMiles(pairs, opts(f));
    expect(out.every((m) => typeof m === "number" && m > 0)).toBe(true);
    const etas = f.etaCalls();
    const sizes = etas.map((c) => c.url.searchParams.get("destinations")!.split("|").length).sort((a, b) => b - a);
    expect(sizes).toEqual([10, 10, 3, 1]); // the second Chicago fix rounds to the same origin and destination: a cache key twin
    expect(Math.max(...sizes)).toBeLessThanOrEqual(MAX_DESTINATIONS);
    expect(etas.map((c) => c.url.searchParams.get("origin"))).toContain("33.75,-84.39");
    for (const c of etas) for (const d of c.url.searchParams.get("destinations")!.split("|")) for (const n of d.split(",")) expect(n.split(".")[1]?.length ?? 0).toBeLessThanOrEqual(4);
  });

  it("asks once for twin pairs and answers both", async () => {
    const f = fakeApple();
    const out = await roadMiles([pair(1), pair(1)], opts(f));
    expect(out[0]).toBe(out[1]);
    expect(f.etaCalls()).toHaveLength(1);
  });

  it("matches answers by the echoed destination, whatever their order", async () => {
    const f = fakeApple({
      etas: (u) => {
        const ds = u.searchParams.get("destinations")!.split("|").map((d) => d.split(",").map(Number));
        const [olat, olng] = u.searchParams.get("origin")!.split(",").map(Number);
        const etas = ds.map(([lat, lng], k) => ({ destination: { latitude: lat, longitude: lng }, distanceMeters: greatCircleMiles({ lat: olat, lng: olng }, { lat, lng }) * (1.1 + k * 0.1) * M_PER_MI }));
        return Response.json({ etas: etas.reverse() });
      },
    });
    const out = (await roadMiles([pair(0), pair(1)], opts(f))) as number[];
    const gc = (k: number) => greatCircleMiles(CHICAGO, pair(k).to); // answers are scaled to the exact truck position
    expect(out[0] / gc(0)).toBeCloseTo(1.1, 3);
    expect(out[1] / gc(1)).toBeCloseTo(1.2, 3);
  });
});

describe("host allow-list", () => {
  it("allows only https on Apple's documented host", () => {
    expect(APPLE_MAPS_HOSTS).toEqual(["maps-api.apple.com"]);
    expect(isAppleUrl("https://maps-api.apple.com/v1/etas?x=1")).toBe(true);
    for (const u of ["http://maps-api.apple.com/v1/etas", "https://maps-api.apple.com.evil.io/v1", "https://evil.io/maps-api.apple.com", "https://u:p@maps-api.apple.com/", "https://maps-api.apple.com:8443/", "nonsense"]) expect(isAppleUrl(u), u).toBe(false);
  });

  it("every request goes to that host", async () => {
    const f = fakeApple();
    await roadMiles(Array.from({ length: 12 }, (_, k) => pair(k)), opts(f));
    expect(f.calls.length).toBeGreaterThan(0);
    for (const c of f.calls) expect(c.url.host).toBe("maps-api.apple.com");
  });
});

describe("timeouts and the budget", () => {
  const hang = (u: URL, n: number, init?: RequestInit) => new Promise<Response>(() => void [u, n, init]);

  it("a request past its timeout is null", async () => {
    const f = fakeApple();
    const slow = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) =>
      String(input).includes("/v1/etas")
        ? new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason)))
        : f.fetch(input, init),
    );
    const out = await roadMiles([pair(1)], opts(f, { fetch: slow as unknown as typeof fetch, requestTimeoutMs: 20, budgetMs: 1000 }));
    expect(out).toEqual([null]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("timeout"));
  });

  it("the whole call ends at the budget even when fetch ignores the abort", async () => {
    const f = fakeApple({ etas: (u, n) => (n === 1 ? Response.json({ etas: [] }) : hang(u, n)) });
    const t = Date.now();
    const out = await roadMiles(
      Array.from({ length: 12 }, (_, k) => pair(k)),
      opts(f, { budgetMs: 60 }),
    );
    expect(Date.now() - t).toBeLessThan(1000);
    expect(out).toEqual(Array(12).fill(null));
  });

  it("answers that came back before the budget are kept", async () => {
    const f = fakeApple({ etas: (u, n) => (n === 1 ? fakeApple().fetch(u.href).then((r) => r) : hang(u, n)) });
    // Two origins: the first answers, the second hangs.
    const out = await roadMiles([pair(1), pair(1, { lat: 30, lng: -90 })], opts(f, { budgetMs: 80 }));
    expect(typeof out[0]).toBe("number");
    expect(out[1]).toBeNull();
  });
});

describe("failures are null, never an exception", () => {
  const cases: [string, (u: URL) => Response | Promise<Response>][] = [
    ["400", () => new Response("{}", { status: 400 })],
    ["500", () => new Response("{}", { status: 500 })],
    ["network", () => Promise.reject(new TypeError("fetch failed"))],
    ["not json", () => new Response("<html>", { status: 200 })],
    ["no etas", () => Response.json({ nope: [] })],
    ["etas not an array", () => Response.json({ etas: {} })],
    ["count mismatch", () => Response.json({ etas: [{ distanceMeters: 1000 }, { distanceMeters: 1000 }, { distanceMeters: 1000 }] })],
    ["string meters", () => Response.json({ etas: [{ distanceMeters: "100000" }, { distanceMeters: null }] })],
    ["NaN-ish meters", () => Response.json({ etas: [{ distanceMeters: -5 }, { distanceMeters: 1e308 * 10 }] })],
  ];
  for (const [name, etas] of cases) {
    it(name, async () => {
      const f = fakeApple({ etas });
      await expect(roadMiles([pair(1), pair(2)], opts(f))).resolves.toEqual([null, null]);
    });
  }

  it("a throwing fetch implementation is null too", async () => {
    const boom = (() => {
      throw new Error("sync boom");
    }) as unknown as typeof fetch;
    await expect(roadMiles([pair(1)], opts(fakeApple(), { fetch: boom }))).resolves.toEqual([null]);
  });

  it("pairs with broken coordinates are null and never sent", async () => {
    const f = fakeApple();
    const out = await roadMiles([{ from: { lat: Number.NaN, lng: 1 }, to: { lat: 1, lng: 1 } }, { from: CHICAGO, to: { lat: 95, lng: 0 } }], opts(f));
    expect(out).toEqual([null, null]);
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

describe("plausibility", () => {
  const a = { lat: 41.88, lng: -87.63 };
  const b = { lat: 39.77, lng: -86.16 };
  const gc = greatCircleMiles(a, b);
  it("keeps 0.9× to 6× of the great circle, with a little slack", () => {
    expect(plausibleMiles(gc * 1.2 * M_PER_MI, a, b)).toBeCloseTo(gc * 1.2, 6);
    expect(plausibleMiles(gc * 0.9 * M_PER_MI, a, b)).not.toBeNull();
    expect(plausibleMiles(gc * 0.8 * M_PER_MI, a, b)).toBeNull();
    expect(plausibleMiles(gc * 6 * M_PER_MI, a, b)).not.toBeNull();
    expect(plausibleMiles(gc * 6.2 * M_PER_MI, a, b)).toBeNull();
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, -1, "1", null, undefined]) expect(plausibleMiles(v, a, b)).toBeNull();
  });

  it("a short hop may be a few miles even when the straight line is almost nothing", () => {
    expect(plausibleMiles(3 * M_PER_MI, a, { lat: 41.881, lng: -87.631 })).toBeCloseTo(3, 6);
  });

  it("an implausible answer from Apple is null for that pair", async () => {
    const f = fakeApple({ factor: 10 });
    expect(await roadMiles([pair(1)], opts(f))).toEqual([null]);
  });
});

describe("cache", () => {
  it("hits within 10 minutes, asks again after", async () => {
    const f = fakeApple();
    const [first] = await roadMiles([pair(1)], opts(f));
    clock += CACHE_TTL_MS - 1;
    expect(await roadMiles([pair(1)], opts(f))).toEqual([first]);
    expect(f.etaCalls()).toHaveLength(1);
    clock += 2;
    await roadMiles([pair(1)], opts(f));
    expect(f.etaCalls()).toHaveLength(2);
  });

  it("a truck that moved less than the rounding hits the same entry", async () => {
    const f = fakeApple();
    await roadMiles([pair(1, { lat: 41.8781, lng: -87.6298 })], opts(f));
    await roadMiles([pair(1, { lat: 41.8792, lng: -87.6311 })], opts(f));
    expect(f.etaCalls()).toHaveLength(1);
  });

  it("keeps a failure for 2 minutes so a failing Apple is not hammered", async () => {
    const f = fakeApple({ etas: () => new Response("", { status: 503 }) });
    await roadMiles([pair(1)], opts(f));
    clock += NEGATIVE_TTL_MS - 1;
    expect(await roadMiles([pair(1)], opts(f))).toEqual([null]);
    expect(f.etaCalls()).toHaveLength(1);
    clock += 2;
    await roadMiles([pair(1)], opts(f));
    expect(f.etaCalls()).toHaveLength(2);
  });

  it("stays within its bound, evicting the least recently used", async () => {
    const f = fakeApple();
    const many = Array.from({ length: CACHE_MAX + 5 }, (_, k) => ({ from: CHICAGO, to: { lat: 30 + Math.floor(k / 100) * 0.01, lng: -90 - (k % 100) * 0.01 } }));
    for (let k = 0; k < many.length; k += 40) await roadMiles(many.slice(k, k + 40), opts(f));
    expect(roadMilesCacheSize()).toBe(CACHE_MAX);
    const calls = f.etaCalls().length;
    await roadMiles([many[0]], opts(f)); // evicted: asked again
    expect(f.etaCalls().length).toBe(calls + 1);
    await roadMiles([many[many.length - 1]], opts(f)); // recent: a hit
    expect(f.etaCalls().length).toBe(calls + 1);
  });
});

describe("per-call cap", () => {
  it("looks up at most 40 uncached pairs; the rest are null and not cached", async () => {
    const f = fakeApple();
    const pairs = Array.from({ length: 45 }, (_, k) => pair(k));
    const out = await roadMiles(pairs, opts(f));
    expect(out.filter((m) => m !== null)).toHaveLength(40);
    expect(out.slice(40)).toEqual([null, null, null, null, null]);
    const next = await roadMiles(pairs, opts(f));
    expect(next.every((m) => m !== null)).toBe(true);
  });

  it("the cap is a parameter", async () => {
    const f = fakeApple();
    const out = await roadMiles([pair(1), pair(2), pair(3)], opts(f, { maxLookups: 1 }));
    expect(out.filter((m) => m !== null)).toHaveLength(1);
  });
});

describe("429 back-off", () => {
  it("stops calling for Retry-After seconds, then tries again", async () => {
    const f = fakeApple({ etas: (u, n) => (n === 1 ? new Response("", { status: 429, headers: { "Retry-After": "120" } }) : Response.json({ etas: [{ distanceMeters: 300 * M_PER_MI }] })) });
    expect(await roadMiles([pair(1)], opts(f))).toEqual([null]);
    clock += 119_000;
    expect(await roadMiles([pair(2)], opts(f))).toEqual([null]);
    expect(f.etaCalls()).toHaveLength(1);
    clock += 2_000;
    await roadMiles([pair(1)], opts(f)); // the 429 was not cached as a failure
    expect(f.etaCalls()).toHaveLength(2);
  });

  it("defaults to 5 minutes, also when the token endpoint says 429", async () => {
    const f = fakeApple({ token: () => new Response("", { status: 429 }) });
    await roadMiles([pair(1)], opts(f));
    clock += 5 * 60_000 - 1;
    await roadMiles([pair(1)], opts(f));
    expect(f.calls).toHaveLength(1);
    clock += 2;
    await roadMiles([pair(1)], opts(f));
    expect(f.calls).toHaveLength(2);
  });

  it("cached answers are still served during the back-off", async () => {
    const f = fakeApple({ etas: (u, n) => (n === 1 ? fakeApple().fetch(u.href) : new Response("", { status: 429 })) });
    const [a] = await roadMiles([pair(1)], opts(f));
    await roadMiles([pair(2)], opts(f));
    expect(await roadMiles([pair(1), pair(3)], opts(f))).toEqual([a, null]);
  });
});

describe("the warning", () => {
  it("is one line with a status and a count, no coordinates or tokens, at most once a minute", async () => {
    const f = fakeApple({ etas: () => new Response("secret body", { status: 503 }) });
    await roadMiles([pair(1), pair(2)], opts(f));
    expect(warn).toHaveBeenCalledTimes(1);
    const line = warn.mock.calls[0][0] as string;
    expect(line).toBe("[maps] road miles unavailable for 2 pair(s), last status 503; straight-line estimate used");
    expect(line).not.toMatch(/\d+\.\d+|access-|Bearer|TEAM|KEY0|BEGIN|secret/);
    clock += 3 * 60_000; // past the negative TTL
    await roadMiles([pair(1)], opts(f, {}));
    expect(warn).toHaveBeenCalledTimes(2);
    clock += 30_000;
    await roadMiles([pair(3)], opts(f));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("says nothing when everything worked", async () => {
    await roadMiles([pair(1)], opts(fakeApple()));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("daily call budget", () => {
  it("stops calling Apple past the day's budget and starts again the next UTC day", async () => {
    clock = Date.UTC(2026, 10, 16, 23, 0);
    const f = fakeApple();
    // 1 token call + 1 etas call fit a budget of 2; the third call does not.
    expect(typeof (await roadMiles([pair(1)], opts(f, { dailyCalls: 2 })))[0]).toBe("number");
    expect(await roadMiles([pair(2)], opts(f, { dailyCalls: 2 }))).toEqual([null]);
    expect(f.calls).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("daily_budget"));
    clock = Date.UTC(2026, 10, 17, 0, 1); // the budget's failure was not cached
    expect(typeof (await roadMiles([pair(2)], opts(f, { dailyCalls: 2 })))[0]).toBe("number");
    expect(f.calls).toHaveLength(4); // a new access token (the old one expired) and the etas call
  });
});

describe("cache by destination: a moving truck reuses a nearby answer", () => {
  const DEST = { lat: 39.7684, lng: -86.1581 };
  const south = (mi: number) => ({ lat: CHICAGO.lat - mi / 69.05, lng: CHICAGO.lng });
  const ask = (from: { lat: number; lng: number }, f: ReturnType<typeof fakeApple>) => roadMiles([{ from, to: DEST }], opts(f));

  it("a truck 10 miles further along gets the cached answer scaled by the great circles, without a call", async () => {
    const f = fakeApple({ factor: 1.3 });
    const [first] = (await ask(CHICAGO, f)) as number[];
    clock += 5 * 60_000;
    const moved = south(10);
    const [again] = (await ask(moved, f)) as number[];
    expect(f.etaCalls()).toHaveLength(1);
    // Apple measured from the rounded origin: road = 1.3 × gc(41.88,-87.63 → DEST).
    const rounded = { lat: 41.88, lng: -87.63 };
    const road = Math.round(greatCircleMiles(rounded, DEST) * 1.3 * M_PER_MI) / M_PER_MI;
    expect(again).toBeCloseTo((road * greatCircleMiles(moved, DEST)) / greatCircleMiles(rounded, DEST), 6);
    expect(again).toBeLessThan(first);
    expect(REUSE_RADIUS_MI).toBe(15);
  });

  it("a truck more than 15 miles away, or an answer past 10 minutes, is a miss", async () => {
    const f = fakeApple();
    await ask(CHICAGO, f);
    await ask(south(16), f);
    expect(f.etaCalls()).toHaveLength(2);
    clock += CACHE_TTL_MS + 1;
    await ask(south(5), f);
    expect(f.etaCalls()).toHaveLength(3);
  });

  it("scaling: cached road × gc(now) / gc(cached), and the result must stay plausible", () => {
    const to = { lat: 40, lng: -90 };
    const cachedOrigin = { lat: 41, lng: -90 };
    const from = { lat: 40.5, lng: -90 };
    const r = greatCircleMiles(from, to) / greatCircleMiles(cachedOrigin, to);
    expect(scaledHit({ origin: cachedOrigin, miles: 80 }, from, to)).toBeCloseTo(80 * r, 9);
    // Plausible at 2 mi out (6 × 2 + 5 = 17), not once scaled to 10 mi (85 > 65): a miss.
    const two = { lat: 40 + 2 / 69.05, lng: -90 };
    const ten = { lat: 40 + 10 / 69.05, lng: -90 };
    expect(scaledHit({ origin: two, miles: 17 }, ten, to)).toBeUndefined();
  });

  it("near the stop: no scaling; the answer serves as is only from within a mile of its origin", () => {
    const to = { lat: 40, lng: -90 };
    const at = (mi: number, lngMi = 0) => ({ lat: 40 + mi / 69.05, lng: -90 + lngMi / 52.9 });
    // The cached origin is under a mile from the stop.
    expect(scaledHit({ origin: at(0.5), miles: 0.9 }, at(0.5, 0.6), to)).toBe(0.9);
    expect(scaledHit({ origin: at(0.5), miles: 0.9 }, at(3), to)).toBeUndefined();
    // The truck is under a mile from the stop.
    expect(scaledHit({ origin: at(1.5), miles: 2 }, at(0.8), to)).toBe(2);
    expect(scaledHit({ origin: at(5), miles: 6 }, at(0.8), to)).toBeUndefined();
  });

  it("keeps at most 4 answers per destination, dropping the oldest", async () => {
    const f = fakeApple();
    const origins = [0, 20, 40, 60, 80].map(south);
    for (const o of origins) await ask(o, f);
    expect(f.etaCalls()).toHaveLength(5);
    expect(roadMilesCacheSize()).toBe(PER_DESTINATION);
    await ask(origins[4], f); // newest: a hit
    expect(f.etaCalls()).toHaveLength(5);
    await ask(origins[0], f); // oldest was dropped: asked again
    expect(f.etaCalls()).toHaveLength(6);
  });

  it("a failure is remembered for the same stop from within 15 miles, not beyond", async () => {
    const f = fakeApple({ etas: () => new Response("", { status: 503 }) });
    await ask(CHICAGO, f);
    expect(await ask(south(10), f)).toEqual([null]);
    expect(f.etaCalls()).toHaveLength(1);
    await ask(south(20), f);
    expect(f.etaCalls()).toHaveLength(2);
  });
});
