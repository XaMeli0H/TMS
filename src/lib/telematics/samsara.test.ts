// Fixtures written 2026-11-14 from the official reference (see fixtures/samsara/README.md):
//   vehicles-page-1/2.json  ← https://developers.samsara.com/reference/listvehicles
//   stats-feed-*.json       ← https://developers.samsara.com/reference/getvehiclestatsfeed and /docs/vehicle-stats-feed
//   stats-snapshot.json     ← https://developers.samsara.com/reference/getvehiclestats
//   hos-clocks.json         ← https://developers.samsara.com/reference/gethosclocks
//   error.json              ← https://developers.samsara.com/docs/response-codes
// Errors and 429: https://developers.samsara.com/docs/response-codes, https://developers.samsara.com/docs/rate-limits
// No test makes a network request: every call goes to the injected fake fetch.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deadlineIn, TELEMATICS_FETCH_TIMEOUT_MS, type Deadline } from "./budget";
import { createDriver } from "./driver";
import { TelematicsError } from "./errors";
import { createSamsaraDriver, MAX_FEED_PAGES, MAX_LIST_PAGES } from "./samsara";

const TOKEN = "samsara-secret-TEST-123";
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "samsara");
const DATE_HEADER = "Sat, 14 Nov 2026 15:02:03 GMT";

function fx(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function text(body: string, status: number, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain", ...headers } });
}

type Reply = Response | Error | ((url: URL, init: RequestInit) => Response | Promise<Response>);

/**
 * Fake fetch routed by path. Each path has a queue of replies; the last reply
 * repeats, so a feed can keep answering the same way.
 */
function harness(routes: Record<string, Reply[]>, opts: { baseUrl?: string } = {}) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const queues = new Map(Object.entries(routes).map(([k, v]) => [k, [...v]]));
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init: init ?? {} });
    const q = queues.get(url.pathname);
    if (!q || q.length === 0) throw new Error(`unexpected call ${url.pathname}`);
    const r = q.length > 1 ? q.shift()! : q[0];
    if (r instanceof Error) throw r;
    if (typeof r === "function") return r(url, init ?? {});
    return r.clone();
  });
  const sleep = vi.fn(async (ms: number) => {
    void ms;
  });
  const d = createSamsaraDriver(
    { baseUrl: opts.baseUrl },
    { token: TOKEN, fetch: fetchFn as unknown as typeof fetch, sleep, now: () => new Date("2026-11-14T15:05:00Z") },
  );
  return { d, calls, urls: () => calls.map((c) => c.url), sleep, fetchFn };
}

const VEHICLES = "/fleet/vehicles";
const FEED = "/fleet/vehicles/stats/feed";
const SNAPSHOT = "/fleet/vehicles/stats";
const CLOCKS = "/fleet/hos/clocks";

async function caught(p: Promise<unknown>): Promise<TelematicsError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(TelematicsError);
    return e as TelematicsError;
  }
  throw new Error("expected a rejection");
}

/** A clock that moves only when a request is answered. */
function steppingDeadline(budgetMs: number, stepMs: number) {
  let t = 0;
  const deadline: Deadline = deadlineIn(budgetMs, () => t);
  const tick = (r: Response) => () => {
    t += stepMs;
    return r.clone();
  };
  return { deadline, tick };
}

describe("Samsara driver: requests", () => {
  it("sends the bearer token, no-store and no redirects, only to the allowed host", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const { d, calls } = harness({
      [VEHICLES]: [json(fx("vehicles-page-1")), json(fx("vehicles-page-2"))],
      [FEED]: [json(fx("stats-feed-empty"))],
      [CLOCKS]: [json(fx("hos-clocks"))],
    });
    await d.listVehicles();
    await d.getPositions();
    await d.getHosClocks!();
    expect(calls).toHaveLength(4);
    for (const { url, init } of calls) {
      expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
      expect(init.method ?? "GET").toBe("GET");
      expect(init.redirect).toBe("error");
      expect(init.cache).toBe("no-store");
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(url.origin).toBe("https://api.samsara.com");
      expect(url.href).not.toContain(TOKEN);
    }
    expect(timeoutSpy).toHaveBeenCalledWith(TELEMATICS_FETCH_TIMEOUT_MS);
    timeoutSpy.mockRestore();
  });

  it("uses the configured regional host", async () => {
    const { d, urls } = harness(
      { [FEED]: [json(fx("stats-feed-empty"))] },
      { baseUrl: "https://API.eu.samsara.com/" },
    );
    await d.getPositions();
    expect(urls()[0].origin).toBe("https://api.eu.samsara.com");
  });

  it("refuses a base URL outside the allow-list before any request", () => {
    const fetchFn = vi.fn();
    for (const baseUrl of ["https://api.samsara.com.evil.test", "http://api.samsara.com", "https://api.samsara.com@evil.test"]) {
      expect(() =>
        createSamsaraDriver({ baseUrl }, { token: TOKEN, fetch: fetchFn as unknown as typeof fetch }),
      ).toThrow(expect.objectContaining({ kind: "bad_response" }));
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("is what createDriver builds for samsara", async () => {
    const fetchFn = vi.fn(async () => json(fx("stats-feed-empty")));
    const d = createDriver(
      { provider: "samsara", config: {} },
      { token: `  ${TOKEN}  `, fetch: fetchFn as unknown as typeof fetch },
    );
    await expect(d.getPositions()).resolves.toEqual({ positions: [], cursor: "empty-end" });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("Samsara driver: vehicles", () => {
  it("pages vehicles until hasNextPage is false", async () => {
    const { d, urls } = harness({ [VEHICLES]: [json(fx("vehicles-page-1")), json(fx("vehicles-page-2"))] });
    const vehicles = await d.listVehicles();
    expect(urls()).toHaveLength(2);
    expect(urls()[0].searchParams.get("limit")).toBe("512");
    expect(urls()[0].searchParams.has("after")).toBe(false);
    expect(urls()[1].searchParams.get("after")).toBe("veh-page1-end");
    expect(vehicles).toEqual([
      { externalId: "281474977075001", name: "1031", vin: "1TSTFAKE000001031", plate: "TEST031" },
      { externalId: "281474977075002", name: "1032", vin: "1TSTFAKE000001032", plate: null },
      { externalId: "281474977075003", name: "1033", vin: null, plate: null },
    ]);
  });

  it("stops listing on a repeated or empty cursor and at the page cap", async () => {
    const page = (cursor: string) =>
      json({ data: [{ id: `v-${cursor}`, name: "x" }], pagination: { endCursor: cursor, hasNextPage: true } });

    const repeated = harness({ [VEHICLES]: [page("same")] });
    await repeated.d.listVehicles();
    expect(repeated.calls).toHaveLength(2);

    const empty = harness({ [VEHICLES]: [page("")] });
    await empty.d.listVehicles();
    expect(empty.calls).toHaveLength(1);

    let n = 0;
    const endless = harness({ [VEHICLES]: [() => page(`c${n++}`)] });
    const all = await endless.d.listVehicles();
    expect(endless.calls).toHaveLength(MAX_LIST_PAGES);
    expect(all).toHaveLength(MAX_LIST_PAGES);
  });

  it("skips vehicles without an id and tolerates missing fields", async () => {
    const { d } = harness({
      [VEHICLES]: [
        json({
          data: [{ name: "no id" }, { id: 77, name: null, vin: 123, licensePlate: " ab1 " }, null],
          pagination: { endCursor: "", hasNextPage: false },
        }),
      ],
    });
    expect(await d.listVehicles()).toEqual([{ externalId: "77", name: "", vin: null, plate: "ab1" }]);
  });
});

describe("Samsara driver: positions feed", () => {
  it("reads the feed: latest point per vehicle, units converted, cursor returned", async () => {
    const { d, urls } = harness({ [FEED]: [json(fx("stats-feed-page-1")), json(fx("stats-feed-page-2"))] });
    const r = await d.getPositions({ after: null });
    expect(r.positions).toContainEqual({
      externalId: "281474977075001",
      lat: 41.8781,
      lng: -87.6298,
      headingDeg: 152,
      speedMph: 55,
      odometerMi: 300,
      locatedAt: "2026-11-14T15:00:00Z",
      label: "I-65 S, Lowell, IN",
    });
    // Page 2 has the newer point; odometer comes from page 1's gpsOdometerMeters (no OBD value).
    expect(r.positions).toContainEqual({
      externalId: "281474977075002",
      lat: 39.8001,
      lng: -86.2002,
      headingDeg: 10,
      speedMph: 62.4,
      odometerMi: 100,
      locatedAt: "2026-11-14T15:01:00Z",
      label: null,
    });
    expect(r.positions).toHaveLength(2);
    expect(r.positions.map((p) => p.externalId)).not.toContain("281474977075003"); // no usable gps point
    expect(r.cursor).toBe("page1-end"); // "" on the last page keeps the previous cursor
    expect(urls()).toHaveLength(2);
    expect(urls()[0].searchParams.get("types")).toBe("gps,obdOdometerMeters,gpsOdometerMeters");
    expect(urls()[0].searchParams.has("after")).toBe(false);
    expect(urls()[1].searchParams.get("after")).toBe("page1-end");
  });

  it("skips a point without latitude and takes the address name as label", async () => {
    const { d } = harness({ [FEED]: [json({ ...(fx("stats-feed-page-1") as object), pagination: { endCursor: "x", hasNextPage: false } })] });
    const r = await d.getPositions();
    expect(r.positions.find((p) => p.externalId === "281474977075002")).toEqual({
      externalId: "281474977075002",
      lat: 39.7684,
      lng: -86.1581,
      headingDeg: 0,
      speedMph: 0,
      odometerMi: 100,
      locatedAt: "2026-11-14T14:58:00Z",
      label: "Fictional Yard Indianapolis",
    });
  });

  it("parses numeric strings and drops impossible coordinates", async () => {
    const { d } = harness({
      [FEED]: [
        json({
          data: [
            {
              id: "a",
              gps: [{ time: "2026-11-14T15:00:00Z", latitude: "41.5", longitude: "-87.5", headingDegrees: "-90", speedMilesPerHour: "12.5" }],
              obdOdometerMeters: [{ time: "2026-11-14T15:00:00Z", value: "16093.44" }],
            },
            { id: "b", gps: [{ time: "2026-11-14T15:00:00Z", latitude: 91, longitude: 0 }] },
            { id: "c", gps: [{ time: "not a time", latitude: 40, longitude: -80 }] },
            { id: "d", gps: [{ time: "2026-11-14T15:00:00Z", latitude: null, longitude: -80 }] },
            { id: "e", gps: null, obdOdometerMeters: null },
            { gps: [{ time: "2026-11-14T15:00:00Z", latitude: 40, longitude: -80 }] },
          ],
          pagination: { endCursor: "c1", hasNextPage: false },
        }),
      ],
    });
    const r = await d.getPositions();
    expect(r.positions).toEqual([
      { externalId: "a", lat: 41.5, lng: -87.5, headingDeg: 270, speedMph: 12.5, odometerMi: 10, locatedAt: "2026-11-14T15:00:00Z", label: null },
    ]);
  });

  it("passes the stored cursor and restarts once when the cursor is refused with 400", async () => {
    const ok = harness({ [FEED]: [json(fx("stats-feed-empty"))] });
    expect(await ok.d.getPositions({ after: "stored-cursor" })).toEqual({ positions: [], cursor: "empty-end" });
    expect(ok.urls()[0].searchParams.get("after")).toBe("stored-cursor");

    const refused = harness({ [FEED]: [json(fx("error"), 400), json(fx("stats-feed-empty"))] });
    expect(await refused.d.getPositions({ after: "expired-cursor" })).toEqual({ positions: [], cursor: "empty-end" });
    expect(refused.urls()).toHaveLength(2);
    expect(refused.urls()[0].searchParams.get("after")).toBe("expired-cursor");
    expect(refused.urls()[1].searchParams.has("after")).toBe(false);

    const twice = harness({ [FEED]: [json(fx("error"), 400)] });
    expect((await caught(twice.d.getPositions({ after: "expired-cursor" }))).kind).toBe("bad_response");
    expect(twice.calls).toHaveLength(2);

    const noCursor = harness({ [FEED]: [json(fx("error"), 400)] });
    expect((await caught(noCursor.d.getPositions())).kind).toBe("bad_response");
    expect(noCursor.calls).toHaveLength(1);
  });

  it("keeps the stored cursor when the feed returns an empty one", async () => {
    const { d } = harness({ [FEED]: [json({ data: [], pagination: { endCursor: "", hasNextPage: false } })] });
    expect(await d.getPositions({ after: "stored-cursor" })).toEqual({ positions: [], cursor: "stored-cursor" });
  });

  it("stops paging at the deadline and returns what it has", async () => {
    const { deadline, tick } = steppingDeadline(1_000, 2_000);
    const { d, calls } = harness({ [FEED]: [tick(json(fx("stats-feed-page-1"))), tick(json(fx("stats-feed-page-2")))] });
    const r = await d.getPositions({ deadline });
    expect(calls).toHaveLength(1);
    expect(r.cursor).toBe("page1-end");
    expect(r.positions.map((p) => p.externalId).sort()).toEqual(["281474977075001", "281474977075002"]);

    const expired = harness({ [FEED]: [json(fx("stats-feed-page-1"))] });
    expect(await expired.d.getPositions({ after: "stored", deadline: deadlineIn(0) })).toEqual({ positions: [], cursor: "stored" });
    expect(expired.calls).toHaveLength(0);
  });

  it("never loops forever on a feed that keeps saying hasNextPage", async () => {
    const page = (cursor: string) => json({ data: [], pagination: { endCursor: cursor, hasNextPage: true } });

    const repeated = harness({ [FEED]: [page("same")] });
    expect((await repeated.d.getPositions()).cursor).toBe("same");
    expect(repeated.calls).toHaveLength(2);

    const repeatsStored = harness({ [FEED]: [page("stored")] });
    expect((await repeatsStored.d.getPositions({ after: "stored" })).cursor).toBe("stored");
    expect(repeatsStored.calls).toHaveLength(1);

    const empty = harness({ [FEED]: [page("")] });
    expect((await empty.d.getPositions({ after: "stored" })).cursor).toBe("stored");
    expect(empty.calls).toHaveLength(1);

    let n = 0;
    const endless = harness({ [FEED]: [() => page(`c${n++}`)] });
    const r = await endless.d.getPositions();
    expect(endless.calls).toHaveLength(MAX_FEED_PAGES);
    expect(r.cursor).toBe(`c${MAX_FEED_PAGES - 1}`);
  });
});

describe("Samsara driver: HOS clocks", () => {
  it("maps clocks to minutes and duty statuses", async () => {
    const { d, urls } = harness({ [CLOCKS]: [json(fx("hos-clocks"), 200, { date: DATE_HEADER })] });
    const clocks = await d.getHosClocks!();
    expect(urls()[0].searchParams.get("limit")).toBe("512");
    expect(clocks.map((c) => c.dutyStatus)).toEqual([
      "off_duty",
      "sleeper_berth",
      "driving",
      "on_duty",
      "yard_move",
      "personal_conveyance",
      "unknown",
    ]);
    expect(clocks[2]).toEqual({
      externalDriverId: "9003",
      driverName: "Test Driver C",
      externalVehicleId: "281474977075003",
      dutyStatus: "driving",
      driveRemainingMin: 370,
      shiftRemainingMin: 500,
      cycleRemainingMin: 2500,
      capturedAt: "2026-11-14T15:02:03.000Z",
    });
    expect(clocks[6]).toEqual({
      externalDriverId: "9007",
      driverName: "Test Driver G",
      externalVehicleId: null,
      dutyStatus: "unknown",
      driveRemainingMin: null,
      shiftRemainingMin: null,
      cycleRemainingMin: null,
      capturedAt: "2026-11-14T15:02:03.000Z",
    });
  });

  it("uses now() without a Date header, pages, and skips entries without a driver id", async () => {
    const page1 = json({
      data: [
        { driver: { id: "1", name: "A" }, currentDutyStatus: { hosStatusType: "somethingNew" }, clocks: { drive: { driveRemainingDurationMs: "600000" } } },
        { driver: null },
        { currentDutyStatus: null },
      ],
      pagination: { endCursor: "h1", hasNextPage: true },
    });
    const page2 = json({ data: [{ driver: { id: "2" } }], pagination: { endCursor: "", hasNextPage: false } });
    const { d, urls } = harness({ [CLOCKS]: [page1, page2] });
    const clocks = await d.getHosClocks!();
    expect(urls()[1].searchParams.get("after")).toBe("h1");
    expect(clocks).toEqual([
      expect.objectContaining({ externalDriverId: "1", driverName: "A", dutyStatus: "unknown", driveRemainingMin: 10, capturedAt: "2026-11-14T15:05:00.000Z" }),
      expect.objectContaining({ externalDriverId: "2", driverName: "", dutyStatus: "unknown", driveRemainingMin: null }),
    ]);
  });

  it("stops paging clocks at the deadline", async () => {
    const { deadline, tick } = steppingDeadline(1_000, 2_000);
    const page = json({ data: [{ driver: { id: "1" } }], pagination: { endCursor: "h1", hasNextPage: true } });
    const { d, calls } = harness({ [CLOCKS]: [tick(page)] });
    expect(await d.getHosClocks!({ deadline })).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });
});

describe("Samsara driver: errors", () => {
  it("maps 401 to auth and 403 to licence", async () => {
    for (const [status, kind] of [
      [401, "auth"],
      [403, "licence"],
    ] as const) {
      const { d } = harness({
        [VEHICLES]: [json(fx("error"), status)],
        [FEED]: [json(fx("error"), status)],
        [CLOCKS]: [json(fx("error"), status)],
      });
      for (const p of [d.listVehicles(), d.getPositions(), d.getHosClocks!()]) {
        const e = await caught(p);
        expect(e.kind).toBe(kind);
        expect(e.status).toBe(status);
      }
    }
  });

  it("reports a missing HOS licence as a state", async () => {
    const { d } = harness({
      [VEHICLES]: [json(fx("vehicles-page-1")), json(fx("vehicles-page-2"))],
      [SNAPSHOT]: [json(fx("stats-snapshot"))],
      [CLOCKS]: [json(fx("error"), 403)],
    });
    expect(await d.checkCapabilities()).toEqual({ vehicles: 3, gps: "available", hos: "not_licensed" });
  });

  it("checks capabilities: empty HOS is available, snapshot 404 falls back to the feed, vehicles 403 throws", async () => {
    const a = harness({
      [VEHICLES]: [json(fx("vehicles-page-2"))],
      [SNAPSHOT]: [json(fx("error"), 404)],
      [FEED]: [json(fx("stats-feed-empty"))],
      [CLOCKS]: [json({ data: [], pagination: { endCursor: "", hasNextPage: false } })],
    });
    expect(await a.d.checkCapabilities()).toEqual({ vehicles: 1, gps: "available", hos: "available" });
    const snap = a.urls().find((u) => u.pathname === SNAPSHOT)!;
    expect(snap.searchParams.get("types")).toBe("gps");

    const b = harness({
      [VEHICLES]: [json(fx("vehicles-page-2"))],
      [SNAPSHOT]: [json(fx("error"), 403)],
      [CLOCKS]: [json(fx("hos-clocks"))],
    });
    expect(await b.d.checkCapabilities()).toEqual({ vehicles: 1, gps: "not_licensed", hos: "available" });

    const c = harness({ [VEHICLES]: [json(fx("error"), 403)] });
    expect((await caught(c.d.checkCapabilities())).kind).toBe("licence");

    const e = harness({
      [VEHICLES]: [json(fx("vehicles-page-2"))],
      [SNAPSHOT]: [json(fx("stats-snapshot"))],
      [CLOCKS]: [json(fx("error"), 401)],
    });
    expect((await caught(e.d.checkCapabilities())).kind).toBe("auth");
  });

  it("waits Retry-After once on 429, then reports rate_limited with the delay", async () => {
    const once = harness({
      [FEED]: [json(fx("error"), 429, { "retry-after": "0.40235" }), json(fx("stats-feed-empty"))],
    });
    expect((await once.d.getPositions()).cursor).toBe("empty-end");
    expect(once.sleep).toHaveBeenCalledTimes(1);
    expect(once.sleep).toHaveBeenCalledWith(403);

    const twice = harness({ [FEED]: [json(fx("error"), 429, { "retry-after": "0.40235" })] });
    const e = await caught(twice.d.getPositions());
    expect(e.kind).toBe("rate_limited");
    expect(e.retryAfterSec).toBe(0.40235);
    expect(twice.sleep).toHaveBeenCalledTimes(1);
    expect(twice.calls).toHaveLength(2);

    const long = harness({ [FEED]: [json(fx("error"), 429, { "retry-after": "30" })] });
    const e30 = await caught(long.d.getPositions());
    expect(e30.kind).toBe("rate_limited");
    expect(e30.retryAfterSec).toBe(30);
    expect(long.sleep).not.toHaveBeenCalled();
    expect(long.calls).toHaveLength(1);

    const noHeader = harness({ [CLOCKS]: [json(fx("error"), 429), json(fx("hos-clocks"))] });
    expect(await noHeader.d.getHosClocks!()).toHaveLength(7);
    expect(noHeader.sleep).toHaveBeenCalledWith(1000);

    let t = 0;
    const tight = harness({ [FEED]: [json(fx("error"), 429, { "retry-after": "0.40235" })] });
    const eTight = await caught(tight.d.getPositions({ deadline: deadlineIn(300, () => t) }));
    expect(eTight.kind).toBe("rate_limited");
    expect(tight.sleep).not.toHaveBeenCalled();
    t = 0;
  });

  it("maps 500, a thrown fetch and a timeout to unavailable, and HTML to bad_response", async () => {
    const cases: [Reply, string][] = [
      [text("upstream exploded", 500), "unavailable"],
      [text("bad gateway", 502), "unavailable"],
      [new TypeError("fetch failed"), "unavailable"],
      [new DOMException("The operation was aborted due to timeout", "TimeoutError"), "unavailable"],
      [new Response("<html><body>Hello</body></html>", { status: 200, headers: { "content-type": "text/html" } }), "bad_response"],
      [json(fx("error"), 404), "bad_response"],
      [json(fx("error"), 405), "bad_response"],
      [json({ data: [] }), "bad_response"],
      [json({ data: {}, pagination: { endCursor: "", hasNextPage: false } }), "bad_response"],
      [json({ pagination: { endCursor: "", hasNextPage: false } }), "bad_response"],
      [json(null), "bad_response"],
      [json([1, 2]), "bad_response"],
    ];
    for (const [reply, kind] of cases) {
      const { d } = harness({ [FEED]: [reply], [VEHICLES]: [reply], [CLOCKS]: [reply] });
      for (const p of [d.getPositions(), d.listVehicles(), d.getHosClocks!()]) {
        expect((await caught(p)).kind).toBe(kind);
      }
    }
  });

  it("aborts a request that outlives the deadline", async () => {
    const hang = (_url: URL, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const { d } = harness({ [FEED]: [hang] });
    const e = await caught(d.getPositions({ deadline: deadlineIn(30) }));
    expect(e.kind).toBe("unavailable");
  });

  it("never puts the token in an error", async () => {
    const echo = `{"message":"invalid token Bearer ${TOKEN}","requestId":"x"}`;
    const failures: Reply[] = [
      new Response(echo, { status: 401 }),
      new Response(echo, { status: 403 }),
      new Response(echo, { status: 404 }),
      new Response(echo, { status: 400 }),
      new Response(echo, { status: 429, headers: { "retry-after": "30" } }),
      new Response(`server error for ${TOKEN}`, { status: 500 }),
      new Response(`<html>${TOKEN}</html>`, { status: 200 }),
      new TypeError(`Headers.append: "Bearer ${TOKEN}" is an invalid header value`),
      new DOMException(`timeout ${TOKEN}`, "TimeoutError"),
    ];
    const errors: unknown[] = [];
    for (const reply of failures) {
      const { d, calls } = harness({ [FEED]: [reply], [VEHICLES]: [reply], [CLOCKS]: [reply], [SNAPSHOT]: [reply] });
      for (const p of [d.getPositions({ after: "c" }), d.listVehicles(), d.getHosClocks!(), d.checkCapabilities()]) {
        errors.push(await caught(p));
      }
      for (const { url } of calls) expect(decodeURIComponent(url.href)).not.toContain(TOKEN);
    }
    // A token that cannot be sent as a header value is refused up front, without echoing it.
    for (const bad of [`${TOKEN}\r\nX-Evil: 1`, `${TOKEN}é`]) {
      try {
        createSamsaraDriver({}, { token: bad, fetch: vi.fn() as unknown as typeof fetch });
        throw new Error("expected a throw");
      } catch (e) {
        expect(e).toBeInstanceOf(TelematicsError);
        expect((e as TelematicsError).kind).toBe("auth");
        errors.push(e);
      }
    }
    for (const e of errors) {
      const err = e as TelematicsError;
      for (const s of [String(err), err.message, JSON.stringify(err), err.stack ?? "", JSON.stringify(Object.entries(err))]) {
        expect(s).not.toContain(TOKEN);
      }
      expect(err.cause).toBeUndefined();
    }
  });
});
