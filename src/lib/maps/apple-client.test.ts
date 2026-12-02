// @vitest-environment node
// The shared Apple Maps Server client through a fake fetch only (no network):
// the off switch, one daily budget with roadMiles, the 429 back-off, the host
// allow-list and a 401 dropping the cached access token.
import { generateKeyPairSync } from "node:crypto";
import { appleCall, appleServerEnabled, resetAppleClientState } from "./apple-client";
import { resetRoadMilesState, roadMiles } from "./apple-distance";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const ENV = { APPLE_MAPS_TEAM_ID: "TEAM000001", APPLE_MAPS_KEY_ID: "KEY0000001", APPLE_MAPS_PRIVATE_KEY: PEM };

let clock = 1_800_000_000_000;
const now = () => clock;

/** A fake Apple: /v1/token gives a token; any other path answers `other(url, n)`. */
function fakeApple(other: (u: URL, n: number) => Response = () => Response.json({ ok: 1 })) {
  const urls: URL[] = [];
  let n = 0;
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.pathname === "/v1/token") return Response.json({ accessToken: `access-${urls.length}`, expiresInSeconds: 1800 });
    n++;
    return other(url, n);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, urls, tokenCalls: () => urls.filter((u) => u.pathname === "/v1/token").length };
}

beforeEach(() => {
  resetRoadMilesState();
  clock = 1_800_000_000_000;
});

it("appleCall returns off without keys", async () => {
  const f = fakeApple();
  expect(await appleCall("/v1/searchAutocomplete", { q: "x" }, { fetch: f.fetch, now, env: {} })).toEqual({ ok: false, status: "off" });
  expect(await appleCall("/v1/searchAutocomplete", { q: "x" }, { fetch: f.fetch, now, env: { ...ENV, TMS_ROAD_ETA: "off" } })).toEqual({ ok: false, status: "off" });
  expect(f.urls).toHaveLength(0);
  expect(appleServerEnabled({})).toBe(false);
  expect(appleServerEnabled(ENV)).toBe(true);
  expect(appleServerEnabled({ ...ENV, TMS_ROAD_ETA: "off" })).toBe(false);
});

it("returns the body of a 200", async () => {
  const f = fakeApple(() => Response.json({ results: [1] }));
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV })).toEqual({ ok: true, body: { results: [1] } });
  expect(f.urls[1].searchParams.get("q")).toBe("x");
});

it("counts one daily budget across roadMiles and appleCall", async () => {
  const f = fakeApple(() => Response.json({ etas: [] }));
  // The token call spends the one call of the day; roadMiles then has none left for etas.
  await roadMiles([{ from: { lat: 41.88, lng: -87.63 }, to: { lat: 39, lng: -86 } }], { fetch: f.fetch, now, env: ENV, dailyCalls: 1, warn: () => {} });
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV, dailyCalls: 1 })).toEqual({ ok: false, status: "daily_budget" });
});

it("honours 429 back-off", async () => {
  const f = fakeApple(() => new Response("", { status: 429, headers: { "retry-after": "60" } }));
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV })).toEqual({ ok: false, status: "429" });
  const calls = f.urls.length;
  clock += 30_000;
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV })).toEqual({ ok: false, status: "429" });
  expect(f.urls.length).toBe(calls);
  clock += 31_000;
  await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV });
  expect(f.urls.length).toBeGreaterThan(calls);
});

it("refuses a host outside APPLE_MAPS_HOSTS", async () => {
  const f = fakeApple();
  const r = await appleCall("@evil.example.com/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV });
  expect(r).toEqual({ ok: false, status: "host" });
  expect(f.urls.every((u) => u.hostname === "maps-api.apple.com")).toBe(true);
});

it("drops the cached access token on a 401", async () => {
  const f = fakeApple((_u, n) => (n === 1 ? new Response("", { status: 401 }) : Response.json({})));
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV })).toEqual({ ok: false, status: "401" });
  await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV });
  expect(f.tokenCalls()).toBe(2);
});

it("a bad JSON body is bad_body; resetAppleClientState forgets the back-off", async () => {
  const f = fakeApple(() => new Response("not json", { status: 200 }));
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: f.fetch, now, env: ENV })).toEqual({ ok: false, status: "bad_body" });
  const g = fakeApple(() => new Response("", { status: 429 }));
  await appleCall("/v1/search", { q: "x" }, { fetch: g.fetch, now, env: ENV });
  resetAppleClientState();
  const h = fakeApple();
  expect(await appleCall("/v1/search", { q: "x" }, { fetch: h.fetch, now, env: ENV })).toEqual({ ok: true, body: { ok: 1 } });
});
