// @vitest-environment node
// Road legs from Apple's directions (fake fetch only) and line simplification.
import { generateKeyPairSync } from "node:crypto";
import { LINE_MAX_POINTS, roadLeg, roadLegAnswer, simplifyLine } from "./apple-directions";
import { resetAppleClientState } from "./apple-client";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ENV = { APPLE_MAPS_TEAM_ID: "TEAM000001", APPLE_MAPS_KEY_ID: "KEY0000001", APPLE_MAPS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
const CHICAGO = { lat: 41.8781, lng: -87.6298 };
const DALLAS = { lat: 32.7767, lng: -96.797 };

function fakeApple(answer: (u: URL) => Response) {
  const urls: URL[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.pathname === "/v1/token") return Response.json({ accessToken: "a", expiresInSeconds: 1800 });
    return answer(url);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, urls };
}

const directions = (meters: number) =>
  Response.json({
    routes: [{ distanceMeters: meters, durationSeconds: 50000, stepIndexes: [0, 1], transportType: "AUTOMOBILE" }],
    steps: [{ stepPathIndex: 0, distanceMeters: 1 }, { stepPathIndex: 1, distanceMeters: 1 }],
    stepPaths: [
      [{ latitude: 41.8781, longitude: -87.6298 }, { latitude: 38.6, longitude: -90.2 }],
      [{ latitude: 38.6, longitude: -90.2 }, { latitude: 32.7767, longitude: -96.797 }],
    ],
  });

beforeEach(() => resetAppleClientState());

describe("roadLeg", () => {
  it("1 609 344 m is 1000.0 miles with the route's line, steps joined without repeats", async () => {
    const f = fakeApple(() => directions(1_609_344));
    const leg = await roadLeg(CHICAGO, DALLAS, { fetch: f.fetch, env: ENV });
    expect(leg).toEqual({ miles: 1000, line: [[41.8781, -87.6298], [38.6, -90.2], [32.7767, -96.797]] });
    const call = f.urls.find((u) => u.pathname === "/v1/directions")!;
    expect(call.searchParams.get("transportType")).toBe("Automobile");
    expect(call.searchParams.get("origin")).toBe("41.8781,-87.6298");
  });
  it("an implausible distance is null", async () => {
    const f = fakeApple(() => directions(100));
    expect(await roadLeg(CHICAGO, DALLAS, { fetch: f.fetch, env: ENV })).toBeNull();
  });
  it("a 429 is null", async () => {
    const f = fakeApple(() => new Response("", { status: 429 }));
    expect(await roadLeg(CHICAGO, DALLAS, { fetch: f.fetch, env: ENV })).toBeNull();
  });
  it("no route is null", async () => {
    const f = fakeApple(() => Response.json({ routes: [] }));
    expect(await roadLeg(CHICAGO, DALLAS, { fetch: f.fetch, env: ENV })).toBeNull();
  });
});

describe("roadLegAnswer", () => {
  it("tells Apple's 'no route' from a failure", async () => {
    const none = fakeApple(() => Response.json({ routes: [] }));
    expect(await roadLegAnswer(CHICAGO, DALLAS, { fetch: none.fetch, env: ENV })).toBe("none");
    resetAppleClientState();
    const implausible = fakeApple(() => directions(100));
    expect(await roadLegAnswer(CHICAGO, DALLAS, { fetch: implausible.fetch, env: ENV })).toBe("none");
    resetAppleClientState();
    const busy = fakeApple(() => new Response("", { status: 429 }));
    expect(await roadLegAnswer(CHICAGO, DALLAS, { fetch: busy.fetch, env: ENV })).toBeNull();
    resetAppleClientState();
    const off = fakeApple(() => directions(1_609_344));
    expect(await roadLegAnswer(CHICAGO, DALLAS, { fetch: off.fetch, env: {} })).toBeNull();
  });
});

describe("simplifyLine", () => {
  const pts = Array.from({ length: 1000 }, (_, i) => [30 + i / 1000, -90 - i / 1000] as [number, number]);
  it("1 000 points become at most 300, first and last kept, order kept", () => {
    const out = simplifyLine(pts, LINE_MAX_POINTS);
    expect(LINE_MAX_POINTS).toBe(300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out[0]).toEqual(pts[0]);
    expect(out.at(-1)).toEqual(pts[999]);
    for (let i = 1; i < out.length; i++) expect(out[i][0]).toBeGreaterThan(out[i - 1][0]);
  });
  it("a short line is kept as is", () => {
    expect(simplifyLine(pts.slice(0, 5), 300)).toEqual(pts.slice(0, 5));
  });
});
