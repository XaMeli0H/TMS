import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resetAppleClientState } from "@/lib/maps/apple-client";
import { straightLegMiles } from "./miles";
import type { RouteStop } from "./route";
import { ROUTE_LEG_TTL_DAYS, routeFor } from "./route-server";

vi.mock("server-only", () => ({}));

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ENV = { APPLE_MAPS_TEAM_ID: "TEAM000001", APPLE_MAPS_KEY_ID: "KEY0000001", APPLE_MAPS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
const ORG = "00000000-0000-0000-0000-00000000000a";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const CHI = { lat: 41.8781, lng: -87.6298 };
const DAL = { lat: 32.7767, lng: -96.797 };
const STOPS: RouteStop[] = [
  { ...CHI, stop_type: "pickup", sequence: 1, name: "A" },
  { ...DAL, stop_type: "delivery", sequence: 2, name: "B" },
];

type Row = Record<string, unknown>;

/** A fake Supabase client: records filters and writes on route_legs, answers reads from `rows`. */
function fakeDb(rows: Row[], opts: { readError?: boolean } = {}) {
  const log = { filters: [] as [string, string, unknown][], inserts: [] as Row[][], updates: [] as { values: Row; id: unknown }[] };
  const from = (table: string) => {
    if (table !== "route_legs") throw new Error(`unexpected table ${table}`);
    const filters: [string, unknown][] = [];
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (log.filters.push(["eq", c, v]), filters.push([c, v]), q),
      in: (c: string, v: unknown) => (log.filters.push(["in", c, v]), q),
      limit: () => q,
      then: (res: (v: unknown) => unknown) =>
        res(opts.readError ? { data: null, error: { message: "boom" } } : { data: rows.filter((r) => filters.every(([c, v]) => r[c] === v)), error: null }),
      insert: () => {
        throw new Error("a plain insert fails the batch on a concurrent duplicate");
      },
      update: (values: Row) => ({
        eq: (_c: string, id: unknown) => ({
          eq: () => {
            log.updates.push({ values, id });
            return { then: (res: (v: unknown) => unknown) => res({ error: null }) };
          },
        }),
      }),
      upsert: (values: Row[], o?: { onConflict?: string; ignoreDuplicates?: boolean }) => {
        if (!o?.ignoreDuplicates) throw new Error("a merging upsert needs update rights on the key columns");
        log.inserts.push(values);
        return { then: (res: (v: unknown) => unknown) => res({ error: null }) };
      },
    };
    return q;
  };
  return { client: { from } as unknown as SupabaseClient, log };
}

function fakeApple(answer: () => Response | Promise<Response>) {
  const calls: URL[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/token") return Response.json({ accessToken: "a", expiresInSeconds: 1800 });
    calls.push(url);
    return answer();
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const directions = (meters: number) =>
  Response.json({
    routes: [{ distanceMeters: meters, stepIndexes: [0] }],
    steps: [{ stepPathIndex: 0 }],
    stepPaths: [[{ latitude: CHI.lat, longitude: CHI.lng }, { latitude: DAL.lat, longitude: DAL.lng }]],
  });

const cached = (fetchedAt: string, road_mi: number | null = 967.4): Row => ({
  id: "leg-1",
  organization_id: ORG,
  from_lat: CHI.lat,
  from_lng: CHI.lng,
  to_lat: DAL.lat,
  to_lng: DAL.lng,
  road_mi,
  line: road_mi === null ? null : [[CHI.lat, CHI.lng], [DAL.lat, DAL.lng]],
  fetched_at: fetchedAt,
});

beforeEach(() => resetAppleClientState());

describe("routeFor", () => {
  it("uses cached legs without calling Apple", async () => {
    const db = fakeDb([cached("2026-11-20T00:00:00Z")]);
    const apple = fakeApple(() => directions(1_556_000));
    const legs = await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(apple.calls).toHaveLength(0);
    expect(legs).toEqual([{ from: CHI, to: DAL, miles: 967.4, line: [[CHI.lat, CHI.lng], [DAL.lat, DAL.lng]], road: true, empty: false }]);
    expect(db.log.inserts).toHaveLength(0);
  });

  it("a cached 'no route' gives the straight leg without calling Apple", async () => {
    const db = fakeDb([cached("2026-11-20T00:00:00Z", null)]);
    const apple = fakeApple(() => directions(1_556_000));
    const legs = await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(apple.calls).toHaveLength(0);
    expect(legs[0]).toMatchObject({ miles: straightLegMiles(CHI, DAL), road: false, line: null });
  });

  it(`refetches a leg older than ${ROUTE_LEG_TTL_DAYS} days`, async () => {
    const db = fakeDb([cached("2026-08-01T00:00:00Z")]);
    const apple = fakeApple(() => directions(1_609_344));
    const legs = await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(apple.calls).toHaveLength(1);
    expect(legs[0].miles).toBe(1000);
    expect(db.log.updates).toHaveLength(1);
    expect(db.log.updates[0]).toMatchObject({ id: "leg-1", values: { road_mi: 1000, fetched_at: new Date(NOW).toISOString() } });
  });

  it("writes new legs", async () => {
    const db = fakeDb([]);
    const apple = fakeApple(() => directions(1_609_344));
    await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(db.log.inserts).toEqual([
      [{ organization_id: ORG, from_lat: CHI.lat, from_lng: CHI.lng, to_lat: DAL.lat, to_lng: DAL.lng, road_mi: 1000, line: [[CHI.lat, CHI.lng], [DAL.lat, DAL.lng]], fetched_at: new Date(NOW).toISOString() }],
    ]);
  });

  it("writes road_mi null when Apple has no route", async () => {
    const db = fakeDb([]);
    const apple = fakeApple(() => Response.json({ routes: [] }));
    await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(db.log.inserts[0][0]).toMatchObject({ road_mi: null, line: null });
  });

  it("does not write when asked not to", async () => {
    const db = fakeDb([]);
    const apple = fakeApple(() => directions(1_609_344));
    await routeFor(db.client, ORG, STOPS, null, { write: false, call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(db.log.inserts).toHaveLength(0);
  });

  it("cache only: a missing leg is the straight estimate, Apple is not called and nothing is written", async () => {
    const db = fakeDb([]);
    const apple = fakeApple(() => directions(1_609_344));
    const legs = await routeFor(db.client, ORG, STOPS, null, { ask: false, call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(apple.calls).toHaveLength(0);
    expect(db.log.inserts).toHaveLength(0);
    expect(legs[0]).toMatchObject({ miles: straightLegMiles(CHI, DAL), road: false, line: null });
  });

  it("returns straight legs when Apple times out, and writes nothing", async () => {
    const db = fakeDb([]);
    const apple = fakeApple(() => new Promise<Response>(() => {}));
    const t0 = Date.now();
    const legs = await routeFor(db.client, ORG, STOPS, null, { budgetMs: 50, call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(legs[0]).toMatchObject({ miles: straightLegMiles(CHI, DAL), road: false });
    expect(db.log.inserts).toHaveLength(0);
  });

  it("does not cache a failure (429)", async () => {
    const db = fakeDb([]);
    const apple = fakeApple(() => new Response("", { status: 429 }));
    const legs = await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(legs[0].road).toBe(false);
    expect(db.log.inserts).toHaveLength(0);
  });

  it("filters reads by organization_id", async () => {
    const db = fakeDb([{ ...cached("2026-11-20T00:00:00Z"), organization_id: "other-room" }]);
    const apple = fakeApple(() => directions(1_609_344));
    const legs = await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(db.log.filters).toContainEqual(["eq", "organization_id", ORG]);
    expect(apple.calls).toHaveLength(1);
    expect(legs[0].miles).toBe(1000);
  });

  it("treats a read error as a miss and never throws", async () => {
    const db = fakeDb([], { readError: true });
    const apple = fakeApple(() => directions(1_609_344));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const legs = await routeFor(db.client, ORG, STOPS, null, { call: { fetch: apple.fetch, env: ENV }, now: () => NOW });
    expect(legs[0].miles).toBe(1000);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("no legs, no reads", async () => {
    const db = fakeDb([]);
    expect(await routeFor(db.client, ORG, [STOPS[0]], null, { now: () => NOW })).toEqual([]);
    expect(db.log.filters).toHaveLength(0);
  });
});
