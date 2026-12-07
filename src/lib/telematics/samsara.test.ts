// Fixtures written 2026-11-14 from the official reference (see fixtures/samsara/README.md):
//   vehicles-page-1/2.json  ← https://developers.samsara.com/reference/listvehicles
//   stats-feed-*.json       ← https://developers.samsara.com/reference/getvehiclestatsfeed and /docs/vehicle-stats-feed
//   stats-snapshot.json     ← https://developers.samsara.com/reference/getvehiclestats
//   stats-snapshot-vitals*.json ← field names of a read-only probe of a real token, 2026-11-29 (fictional values)
//   trailers.json, trailer-stats-gps.json ← field names of a read-only probe of a real token, 2026-11-29 (fictional values)
//   hos-clocks.json         ← https://developers.samsara.com/reference/gethosclocks
//   error.json              ← https://developers.samsara.com/docs/response-codes
// Errors and 429: https://developers.samsara.com/docs/response-codes, https://developers.samsara.com/docs/rate-limits
// No test makes a network request: every call goes to the injected fake fetch.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deadlineIn, SYNC_BUDGET_MS, TELEMATICS_FETCH_TIMEOUT_MS, type Deadline } from "./budget";
import { createDriver } from "./driver";
import { TelematicsError } from "./errors";
import { TelematicsIncomplete } from "./types";
import { createSamsaraDriver, MAX_FEED_PAGES, MAX_LIST_PAGES, MAX_RETRY_AFTER_SEC } from "./samsara";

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
function harness(routes: Record<string, Reply[]>, opts: { baseUrl?: string; now?: () => Date } = {}) {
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
    { token: TOKEN, fetch: fetchFn as unknown as typeof fetch, sleep, now: opts.now ?? (() => new Date("2026-11-14T15:05:00Z")) },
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

  it("stops listing at the deadline, and applies a sync budget when none is given", async () => {
    const page = (cursor: string) =>
      json({ data: [{ id: `v-${cursor}`, name: "x" }], pagination: { endCursor: cursor, hasNextPage: true } });
    let n = 0;
    const { deadline, tick } = steppingDeadline(1_000, 2_000);
    const h = harness({ [VEHICLES]: [() => tick(page(`c${n++}`))()] });
    expect(await h.d.listVehicles({ deadline })).toHaveLength(1);
    expect(h.calls).toHaveLength(1);

    // Without a deadline: the internal one is SYNC_BUDGET_MS on ctx.now.
    let t = Date.parse("2026-11-14T15:05:00Z");
    let m = 0;
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const slow = harness(
      {
        [VEHICLES]: [
          () => {
            t += SYNC_BUDGET_MS / 2;
            return page(`s${m++}`);
          },
        ],
      },
      { now: () => new Date(t) },
    );
    expect(await slow.d.listVehicles()).toHaveLength(2);
    expect(slow.calls).toHaveLength(2);
    expect(timeoutSpy).toHaveBeenCalledWith(TELEMATICS_FETCH_TIMEOUT_MS);
    timeoutSpy.mockRestore();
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

  it("passes make, model and a whole year on when the provider sends them", async () => {
    const { d } = harness({
      [VEHICLES]: [
        json({
          data: [
            { id: "1", name: "101", make: " Freightliner ", model: "Cascadia", year: "2021" },
            { id: "2", name: "102", make: "", model: 7, year: "20.5" },
          ],
          pagination: { endCursor: "", hasNextPage: false },
        }),
      ],
    });
    expect(await d.listVehicles()).toEqual([
      { externalId: "1", name: "101", vin: null, plate: null, make: "Freightliner", model: "Cascadia", year: 2021 },
      { externalId: "2", name: "102", vin: null, plate: null },
    ]);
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
      locatedAt: "2026-11-14T15:00:00.000Z",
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
      locatedAt: "2026-11-14T15:01:00.000Z",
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
      locatedAt: "2026-11-14T14:58:00.000Z",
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
      { externalId: "a", lat: 41.5, lng: -87.5, headingDeg: 270, speedMph: 12.5, odometerMi: 10, locatedAt: "2026-11-14T15:00:00.000Z", label: null },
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

  it("restarts once for any other 4xx on a stored cursor, but not for 401, 403 or 429", async () => {
    for (const status of [404, 410, 422]) {
      const h = harness({ [FEED]: [json(fx("error"), status), json(fx("stats-feed-empty"))] });
      expect(await h.d.getPositions({ after: "expired-cursor" })).toEqual({ positions: [], cursor: "empty-end" });
      expect(h.urls()).toHaveLength(2);
      expect(h.urls()[1].searchParams.has("after")).toBe(false);

      const again = harness({ [FEED]: [json(fx("error"), status)] });
      const e = await caught(again.d.getPositions({ after: "expired-cursor" }));
      expect(e.kind).toBe("bad_response");
      expect(e.status).toBe(status);
      expect(again.calls).toHaveLength(2);
    }
    for (const [status, kind] of [
      [401, "auth"],
      [403, "licence"],
      [429, "rate_limited"],
    ] as const) {
      const h = harness({ [FEED]: [json(fx("error"), status, { "retry-after": "30" })] });
      expect((await caught(h.d.getPositions({ after: "stored-cursor" }))).kind).toBe(kind);
      expect(h.calls).toHaveLength(1);
    }
    // A 4xx after the first page is not a stale stored cursor.
    const later = harness({ [FEED]: [json(fx("stats-feed-page-1")), json(fx("error"), 404)] });
    expect((await caught(later.d.getPositions({ after: "stored-cursor" }))).kind).toBe("bad_response");
    expect(later.calls).toHaveLength(2);
  });

  it("sanitises fixes: ISO time, no fix from the future, no 0,0", async () => {
    const page = (gps: unknown[], cursor = "next") =>
      json({ data: [{ id: "v1", gps }], pagination: { endCursor: cursor, hasNextPage: false } });
    const ok = { latitude: 41.5, longitude: -87.5 };
    const h = harness({
      [FEED]: [
        page([
          { time: "2026-11-14T09:59:00-05:00", ...ok }, // 14:59Z, oldest valid
          { time: "2026-11-14T15:04:00Z", latitude: 0, longitude: 0 }, // no GPS lock
          { time: "2026-11-14T15:10:01Z", ...ok, latitude: 42 }, // 5 min 1 s ahead of now()
        ]),
      ],
    });
    expect((await h.d.getPositions()).positions).toEqual([
      expect.objectContaining({ externalId: "v1", lat: 41.5, locatedAt: "2026-11-14T14:59:00.000Z" }),
    ]);

    const edge = harness({ [FEED]: [page([{ time: "2026-11-14T15:09:00Z", ...ok }])] });
    expect((await edge.d.getPositions()).positions[0].locatedAt).toBe("2026-11-14T15:09:00.000Z"); // exactly 4 min ahead is kept (fix round 1)
    const over = harness({ [FEED]: [page([{ time: "2026-11-14T15:09:00.001Z", ...ok }])] });
    expect((await over.d.getPositions()).positions).toEqual([]); // 4 min + 1 ms is dropped

    const zeroOnly = harness({ [FEED]: [page([{ time: "2026-11-14T15:00:00Z", latitude: 0, longitude: 0 }], "after-dropped")] });
    // Only lat 0 AND lng 0 is dropped; a dropped fix still advances the cursor.
    expect(await zeroOnly.d.getPositions({ after: "stored" })).toEqual({ positions: [], cursor: "after-dropped" });
    const equator = harness({ [FEED]: [page([{ time: "2026-11-14T15:00:00Z", latitude: 0, longitude: -80 }])] });
    expect((await equator.d.getPositions()).positions).toHaveLength(1);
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

  // Task 5: a feed request cut off by the run's deadline keeps what was read.
  const timeoutError = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
  /** A clock the test moves by hand: each reply sets the time its request ended at. */
  function manualClock(budgetMs: number) {
    const clock = { t: 0 };
    return { clock, deadline: deadlineIn(budgetMs, () => clock.t) };
  }

  it("returns the pages read and their cursor when the deadline cuts off a later feed request", async () => {
    const { clock, deadline } = manualClock(15_000);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const { d, calls } = harness({
      [FEED]: [
        () => {
          clock.t = 8_000;
          return json(fx("stats-feed-page-1"));
        },
        () => {
          clock.t = 15_000;
          throw timeoutError();
        },
      ],
    });
    try {
      const r = await d.getPositions({ after: "stored", deadline });
      expect(calls).toHaveLength(2);
      // The second request's timeout was the 7 s left of the deadline, not the 10 s per-request timeout.
      expect(timeoutSpy.mock.calls.map((c) => c[0])).toEqual([10_000, 7_000]);
      expect(r.cursor).toBe("page1-end");
      expect(r.positions.map((p) => p.externalId).sort()).toEqual(["281474977075001", "281474977075002"]);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("also keeps what was read when the deadline cuts off reading a later page's body", async () => {
    const { clock, deadline } = manualClock(15_000);
    const broken = () => {
      clock.t = 15_000;
      const body = new ReadableStream({
        pull(c) {
          c.error(timeoutError());
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
    };
    const { d } = harness({
      [FEED]: [
        () => {
          clock.t = 8_000;
          return json(fx("stats-feed-page-1"));
        },
        broken,
      ],
    });
    expect((await d.getPositions({ deadline })).cursor).toBe("page1-end");
  });

  it("aborted by the deadline before any page was processed still throws", async () => {
    for (const after of [null, "stored"]) {
      const { clock, deadline } = manualClock(5_000);
      const { d, calls } = harness({
        [FEED]: [
          () => {
            clock.t = 5_000;
            throw timeoutError();
          },
        ],
      });
      expect((await caught(d.getPositions({ after, deadline }))).kind).toBe("unavailable");
      // No restart without the cursor: a cut-off is not a refused cursor.
      expect(calls).toHaveLength(1);
    }
  });

  it("aborted by the 10-second timeout still throws, and so does a network error inside the deadline", async () => {
    const { clock, deadline } = manualClock(50_000);
    const slow = harness({
      [FEED]: [
        () => {
          clock.t = 1_000;
          return json(fx("stats-feed-page-1"));
        },
        () => {
          clock.t = 11_000; // 10 s later: the request's own timeout, with 39 s of the run left
          throw timeoutError();
        },
      ],
    });
    expect((await caught(slow.d.getPositions({ deadline }))).kind).toBe("unavailable");

    const near = manualClock(15_000);
    const network = harness({
      [FEED]: [
        () => {
          near.clock.t = 8_000;
          return json(fx("stats-feed-page-1"));
        },
        () => {
          near.clock.t = 9_000; // inside the deadline: not a cut-off
          throw new TypeError("fetch failed");
        },
      ],
    });
    expect((await caught(network.d.getPositions({ deadline: near.deadline }))).kind).toBe("unavailable");
  });

  it("other calls still throw when the deadline cuts them off after a page", async () => {
    const page = (cursor: string) => json({ data: [{ id: `v-${cursor}` }], pagination: { endCursor: cursor, hasNextPage: true } });
    for (const path of [VEHICLES, CLOCKS]) {
      const { clock, deadline } = manualClock(15_000);
      const { d } = harness({
        [path]: [
          () => {
            clock.t = 8_000;
            return page("c1");
          },
          () => {
            clock.t = 15_000;
            throw timeoutError();
          },
        ],
      });
      const p = path === VEHICLES ? d.listVehicles({ deadline }) : d.getHosClocks!({ deadline });
      expect((await caught(p)).kind).toBe("unavailable");
    }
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
  it("reads a 401 that names a missing permission as licence, any other 401 as auth", async () => {
    const scope = { message: "Token requires ELD Compliance Settings (US) read permissions to call this endpoint", requestId: "r1" };
    const a = harness({ [CLOCKS]: [json(scope, 401)] });
    const e = await caught(a.d.getHosClocks!());
    expect(e.kind).toBe("licence");
    expect(e.status).toBe(401);

    const b = harness({ [CLOCKS]: [json({ message: "invalid token", requestId: "r2" }, 401)] });
    expect((await caught(b.d.getHosClocks!())).kind).toBe("auth");

    const c = harness({ [CLOCKS]: [new Response("not json", { status: 401 })] });
    expect((await caught(c.d.getHosClocks!())).kind).toBe("auth");
  });

  it("reports hours as not licensed when the token lacks that permission", async () => {
    const scope = { message: "Token requires ELD Compliance Settings (US) read permissions to call this endpoint" };
    const h = harness({
      [VEHICLES]: [json(fx("vehicles-page-2"))],
      [SNAPSHOT]: [json(fx("stats-snapshot"))],
      [CLOCKS]: [json(scope, 401)],
    });
    expect((await h.d.checkCapabilities()).hos).toBe("not_licensed");
  });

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

  it("checks capabilities within the deadline", async () => {
    // Vehicles use up the deadline: no probe is sent and no report is guessed.
    const { deadline, tick } = steppingDeadline(1_000, 2_000);
    const h = harness({
      [VEHICLES]: [tick(json(fx("vehicles-page-2")))],
      [SNAPSHOT]: [json(fx("stats-snapshot"))],
      [CLOCKS]: [json(fx("hos-clocks"))],
    });
    expect((await caught(h.d.checkCapabilities({ deadline }))).kind).toBe("unavailable");
    expect(h.calls.map((c) => c.url.pathname)).toEqual([VEHICLES]);

    // Each request's timeout is bounded by what is left of the deadline.
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const ok = harness({
      [VEHICLES]: [json(fx("vehicles-page-2"))],
      [SNAPSHOT]: [json(fx("stats-snapshot"))],
      [CLOCKS]: [json(fx("hos-clocks"))],
    });
    expect(await ok.d.checkCapabilities({ deadline: deadlineIn(4_000, () => 0) })).toEqual({
      vehicles: 1,
      gps: "available",
      hos: "available",
    });
    expect(timeoutSpy.mock.calls.map((c) => c[0])).toEqual([4_000, 4_000, 4_000]);
    timeoutSpy.mockRestore();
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

    const tight = harness({ [FEED]: [json(fx("error"), 429, { "retry-after": "0.40235" })] });
    const eTight = await caught(tight.d.getPositions({ deadline: deadlineIn(300, () => 0) }));
    expect(eTight.kind).toBe("rate_limited");
    expect(tight.sleep).not.toHaveBeenCalled();
  });

  it("waits on 429 only if 2 seconds of the deadline remain after the wait", async () => {
    const reply = [json(fx("error"), 429, { "retry-after": "0.40235" }), json(fx("stats-feed-empty"))];
    // Wait is 403 ms: 2403 ms left leaves exactly 2000 ms → waits.
    const fits = harness({ [FEED]: reply });
    expect((await fits.d.getPositions({ deadline: deadlineIn(2_403, () => 0) })).cursor).toBe("empty-end");
    expect(fits.sleep).toHaveBeenCalledWith(403);
    // 2402 ms left would leave 1999 ms → no wait, rate_limited at once.
    const short = harness({ [FEED]: reply });
    const e = await caught(short.d.getPositions({ deadline: deadlineIn(2_402, () => 0) }));
    expect(e.kind).toBe("rate_limited");
    expect(e.retryAfterSec).toBe(0.40235);
    expect(short.sleep).not.toHaveBeenCalled();
    expect(short.calls).toHaveLength(1);
  });

  it("caps Retry-After and ignores values it cannot read", async () => {
    const NOW = new Date("2026-11-14T15:05:00Z");
    const cases: [string, number | null][] = [
      ["0.40235", 0.40235],
      ["30", 30],
      [".5", null], // waits (≤ 5 s) — checked separately below
      ["300", 300],
      ["999999999999", MAX_RETRY_AFTER_SEC],
      ["Thu, 01 Jan 2099 00:00:00 GMT", MAX_RETRY_AFTER_SEC],
      ["Sat, 14 Nov 2026 15:05:30 GMT", 30],
      ["Sat, 14 Nov 2026 15:00:00 GMT", null], // in the past: negative, absent
      ["-5", null],
      ["-0.5", null],
      ["1e9", null],
      ["Infinity", null],
      ["NaN", null],
      ["soon", null],
      ["2099-01-01", null],
      ["", null],
    ];
    for (const [header, expected] of cases) {
      if (header === ".5") continue;
      // Up to 5 s → one wait and the same answer again; "30" and up → no wait; absent → the 1 s default wait.
      const h = harness(
        { [FEED]: [json(fx("error"), 429, { "retry-after": header })] },
        { now: () => NOW },
      );
      const e = await caught(h.d.getPositions());
      expect(e.kind, header).toBe("rate_limited");
      expect(e.retryAfterSec, header).toBe(expected);
      expect(e.retryAfterSec ?? 0).toBeLessThanOrEqual(MAX_RETRY_AFTER_SEC);
      if (expected === null) expect(h.sleep, header).toHaveBeenCalledWith(1000);
    }
    const half = harness({ [FEED]: [json(fx("error"), 429, { "retry-after": ".5" }), json(fx("stats-feed-empty"))] });
    await half.d.getPositions();
    expect(half.sleep).toHaveBeenCalledWith(500);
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

// Task 6 fix round 2, ruling 1: the settings screen's calls never wait out a
// 429 inside the request. The sync's default (one wait-and-retry) is above.
describe("retryRateLimit: false (the settings screen)", () => {
  it.each([
    ["Retry-After: 2", { "retry-after": "2" }, 2],
    ["no Retry-After", {}, null],
    ["a negative Retry-After", { "retry-after": "-5" }, null],
    ["a garbage Retry-After", { "retry-after": "soon" }, null],
  ])("makes one call and reports rate_limited at once for %s", async (_what, headers, said) => {
    const calls: string[] = [];
    const sleep = vi.fn(async () => undefined);
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(new URL(String(input)).pathname);
      return json(fx("error"), 429, headers as Record<string, string>);
    });
    const d = createSamsaraDriver(
      {},
      { token: TOKEN, fetch: fetchFn as unknown as typeof fetch, sleep, now: () => new Date("2026-11-14T15:05:00Z"), retryRateLimit: false },
    );
    const e = await caught(d.listVehicles());
    expect(e.kind).toBe("rate_limited");
    expect(e.retryAfterSec).toBe(said);
    expect(calls).toEqual([VEHICLES]);
    expect(sleep).not.toHaveBeenCalled();
    const e2 = await caught(d.checkCapabilities());
    expect(e2.kind).toBe("rate_limited");
    expect(calls).toEqual([VEHICLES, VEHICLES]);
  });
});

describe("Samsara driver: vitals (fuel and engine state)", () => {
  const VITALS_FIRST = { fuel: { percent: 72, at: "2026-11-29T15:00:00.000Z" }, engine: { state: "on", at: "2026-11-29T14:41:10.000Z" } };

  it("pages the snapshot with the two types only and reads each part", async () => {
    const { d, urls } = harness({
      [SNAPSHOT]: [json(fx("stats-snapshot-vitals")), json(fx("stats-snapshot-vitals-page-2"))],
    });
    const vitals = await d.getVitals!();
    expect(urls()).toHaveLength(2);
    expect(urls()[0].searchParams.get("types")).toBe("fuelPercents,engineStates");
    expect(urls()[0].searchParams.has("limit")).toBe(false);
    expect(urls()[0].searchParams.has("after")).toBe(false);
    expect(urls()[1].searchParams.get("after")).toBe("vitals-page1-end");
    expect(vitals).toEqual([
      { externalId: "281474977075001", ...VITALS_FIRST },
      // Fuel only; the fractional value stays as sent (sync-plan rounds it).
      { externalId: "281474977075002", fuel: { percent: 61.6, at: "2026-11-29T15:00:05.000Z" }, engine: null },
      // Engine "Idle" only, matched without regard to case.
      { externalId: "281474977075003", fuel: null, engine: { state: "idle", at: "2026-11-29T13:20:00.000Z" } },
      // An unknown engine value drops the engine part; an item with neither part is not listed.
      { externalId: "281474977075004", fuel: { percent: 18, at: "2026-11-29T15:00:09.000Z" }, engine: null },
    ]);
  });

  it("drops a part without a readable time or value, and an item without an id", async () => {
    const { d } = harness({
      [SNAPSHOT]: [
        json({
          data: [
            { id: "a", fuelPercent: { value: 50 }, engineState: { time: "2026-11-29T10:00:00Z", value: "OFF" } },
            { id: "b", fuelPercent: { time: "not a time", value: 50 }, engineState: { time: "2026-11-29T10:00:00Z", value: 7 } },
            { id: "c", fuelPercent: { time: "2026-11-29T10:00:00Z", value: "x" } },
            { fuelPercent: { time: "2026-11-29T10:00:00Z", value: 50 } },
            { id: 281474977075009, fuelPercent: { time: "2026-11-29T10:00:00Z", value: "40" } },
            null,
          ],
          pagination: { endCursor: "", hasNextPage: false },
        }),
      ],
    });
    expect(await d.getVitals!()).toEqual([
      { externalId: "a", fuel: null, engine: { state: "off", at: "2026-11-29T10:00:00.000Z" } },
      { externalId: "281474977075009", fuel: { percent: 40, at: "2026-11-29T10:00:00.000Z" }, engine: null },
    ]);
  });

  it("reads a 401 that names a missing permission as licence, any other 401 as auth, without the body", async () => {
    const scope = { message: "Token requires Vehicle Statistics read permissions to call this endpoint", requestId: "r1" };
    const e = await caught(harness({ [SNAPSHOT]: [json(scope, 401)] }).d.getVitals!());
    expect(e.kind).toBe("licence");
    expect(e.status).toBe(401);
    expect(e.message).not.toContain("Vehicle Statistics");
    expect((await caught(harness({ [SNAPSHOT]: [json({ message: "invalid token" }, 401)] }).d.getVitals!())).kind).toBe("auth");
    expect((await caught(harness({ [SNAPSHOT]: [json({}, 429)] }).d.getVitals!())).kind).toBe("rate_limited");
  });

  it("stops on a repeated or empty cursor and at the page cap", async () => {
    const page = (cursor: string) =>
      json({
        data: [{ id: `v-${cursor}`, fuelPercent: { time: "2026-11-29T10:00:00Z", value: 50 } }],
        pagination: { endCursor: cursor, hasNextPage: true },
      });
    const repeated = harness({ [SNAPSHOT]: [page("same")] });
    await repeated.d.getVitals!();
    expect(repeated.calls).toHaveLength(2);
    const empty = harness({ [SNAPSHOT]: [page("")] });
    await empty.d.getVitals!();
    expect(empty.calls).toHaveLength(1);
    let n = 0;
    const endless = harness({ [SNAPSHOT]: [() => page(`c${n++}`)] });
    expect(await endless.d.getVitals!()).toHaveLength(MAX_LIST_PAGES);
    expect(endless.calls).toHaveLength(MAX_LIST_PAGES);
  });

  it("stops at the deadline", async () => {
    let n = 0;
    const { deadline, tick } = steppingDeadline(1_000, 2_000);
    const h = harness({
      [SNAPSHOT]: [
        () =>
          tick(
            json({
              data: [{ id: `v${n}`, fuelPercent: { time: "2026-11-29T10:00:00Z", value: 50 } }],
              pagination: { endCursor: `c${n++}`, hasNextPage: true },
            }),
          )(),
      ],
    });
    expect(await h.d.getVitals!({ deadline })).toHaveLength(1);
    expect(h.calls).toHaveLength(1);
    expect(await harness({ [SNAPSHOT]: [json(fx("stats-snapshot-vitals"))] }).d.getVitals!({ deadline: deadlineIn(0) })).toEqual([]);
  });

  it("sends the token only in the Authorization header", async () => {
    const { d, calls } = harness({ [SNAPSHOT]: [json(fx("stats-snapshot-vitals-page-2"))] });
    await d.getVitals!();
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].url.href).not.toContain(TOKEN);
  });
});

describe("Samsara driver: trailers", () => {
  const TRAILERS = "/fleet/trailers";
  const TRAILER_STATS = "/beta/fleet/trailers/stats";
  const gpsItem = (id: string, gps: unknown) => ({ id, name: `Trailer ${id}`, gps });
  const onePage = (data: unknown[]) => json({ data, pagination: { endCursor: "", hasNextPage: false } });
  const fix = { time: "2026-11-14T15:00:00Z", latitude: 41.5, longitude: -88.1, speedMilesPerHour: 3 };

  it("lists trailers: id and name, page cap and cursor as for vehicles", async () => {
    const { d, urls } = harness({ [TRAILERS]: [json({ ...(fx("trailers") as object), pagination: { endCursor: "tr-1", hasNextPage: true } }), onePage([{ id: "x9", name: " " }, { id: "281474977088001", name: "dup" }])] });
    const list = await d.listTrailers!();
    expect(urls()[0].pathname).toBe(TRAILERS);
    expect(urls()[0].searchParams.get("limit")).toBe("512");
    expect(urls()[1].searchParams.get("after")).toBe("tr-1");
    expect(list).toEqual([
      { externalId: "281474977088001", name: "Trailer 27730" },
      { externalId: "281474977088002", name: "53 Reefer 27845" },
      { externalId: "281474977088003", name: "Yard spare 9001" },
      { externalId: "x9", name: "" },
    ]);
  });

  it("never returns a partial list: the page cap, a repeated cursor, a cursor-less next page and a missing first page throw TelematicsIncomplete", async () => {
    let n = 0;
    const endless = harness({ [TRAILERS]: [() => json({ data: [{ id: `t${n}`, name: "n" }], pagination: { endCursor: `c${n++}`, hasNextPage: true } })] });
    expect(await caught(endless.d.listTrailers!())).toBeInstanceOf(TelematicsIncomplete);
    expect(endless.calls).toHaveLength(MAX_LIST_PAGES);
    const same = harness({ [TRAILERS]: [json({ data: [{ id: "a", name: "n" }], pagination: { endCursor: "same", hasNextPage: true } })] });
    expect(await caught(same.d.listTrailers!())).toBeInstanceOf(TelematicsIncomplete);
    const noCursor = harness({ [TRAILERS]: [json({ data: [{ id: "a", name: "n" }], pagination: { endCursor: "", hasNextPage: true } })] });
    expect(await caught(noCursor.d.listTrailers!())).toBeInstanceOf(TelematicsIncomplete);
    const e = await caught(harness({ [TRAILERS]: [json(fx("trailers"))] }).d.listTrailers!({ deadline: deadlineIn(0) }));
    expect(e).toBeInstanceOf(TelematicsIncomplete);
    expect(e.kind).toBe("unavailable");
  });

  it("a deadline that cuts a later page or its request is incomplete, not a short list", async () => {
    const { deadline, tick } = steppingDeadline(1_000, 2_000);
    const h = harness({ [TRAILERS]: [() => tick(json({ data: [{ id: "a", name: "n" }], pagination: { endCursor: "c1", hasNextPage: true } }))()] });
    expect(await caught(h.d.listTrailers!({ deadline }))).toBeInstanceOf(TelematicsIncomplete);
    const s = steppingDeadline(1_000, 2_000);
    const p = harness({ [TRAILER_STATS]: [() => s.tick(json({ data: [gpsItem("a", fix)], pagination: { endCursor: "c1", hasNextPage: true } }))()] });
    expect(await caught(p.d.getTrailerPositions!({ deadline: s.deadline }))).toBeInstanceOf(TelematicsIncomplete);
  });

  it("reads gps sent as an array of fixes as its latest usable one", async () => {
    const { d } = harness({
      [TRAILER_STATS]: [
        onePage([
          gpsItem("arr", [{ ...fix, time: "2026-11-14T14:00:00Z", latitude: 40 }, { ...fix, time: "2026-11-14T14:30:00Z", latitude: 41 }, { ...fix, time: "2026-11-14T14:45:00Z", latitude: 0, longitude: 0 }]),
          gpsItem("empty", []),
        ]),
      ],
    });
    expect(await d.getTrailerPositions!()).toEqual([expect.objectContaining({ externalId: "arr", lat: 41, locatedAt: "2026-11-14T14:30:00.000Z" })]);
  });

  it("reads trailer positions from the beta stats snapshot, paging with after", async () => {
    const { d, urls, calls } = harness({
      [TRAILER_STATS]: [json(fx("trailer-stats-gps")), onePage([gpsItem("t3", { ...fix, reverseGeo: { formattedLocation: " Gary, IN " } })])],
    });
    const got = await d.getTrailerPositions!();
    expect(urls()).toHaveLength(2);
    expect(urls()[0].searchParams.get("types")).toBe("gps");
    expect(urls()[0].searchParams.has("after")).toBe(false);
    expect(urls()[1].searchParams.get("after")).toBe("trailer-page1-end");
    expect(new Headers(calls[0].init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(got).toEqual([
      { externalId: "281474977088001", name: "Trailer 27730", lat: 41.525, lng: -88.0817, headingDeg: 152, speedMph: 0, locatedAt: "2026-11-14T15:00:00.000Z", label: "Joliet, IL" },
      { externalId: "281474977088002", name: "53 Reefer 27845", lat: 41.8781, lng: -87.6298, headingDeg: 90, speedMph: 54.5, locatedAt: "2026-11-14T14:58:30.000Z", label: null },
      { externalId: "t3", name: "Trailer t3", lat: 41.5, lng: -88.1, headingDeg: null, speedMph: 3, locatedAt: "2026-11-14T15:00:00.000Z", label: "Gary, IN" },
    ]);
  });

  it("drops a 0/0 point, an unreadable or missing time, a future time, out-of-range or missing coordinates and a missing gps", async () => {
    const { d } = harness({
      [TRAILER_STATS]: [
        onePage([
          gpsItem("zero", { ...fix, latitude: 0, longitude: 0 }),
          gpsItem("badtime", { ...fix, time: "yesterday" }),
          gpsItem("notime", { latitude: 41.5, longitude: -88.1 }),
          gpsItem("future", { ...fix, time: "2026-11-14T15:30:00Z" }),
          gpsItem("range", { ...fix, latitude: 91 }),
          gpsItem("nolat", { time: fix.time, longitude: -88.1 }),
          { id: "nogps", name: "x" },
          { name: "noid", gps: fix },
          gpsItem("ok", fix),
        ]),
      ],
    });
    expect((await d.getTrailerPositions!()).map((p) => p.externalId)).toEqual(["ok"]);
  });

  it("reads a 401 that names a missing permission as licence, on both endpoints", async () => {
    const scope = { message: "Token requires Trailers read permissions to call this endpoint", requestId: "r1" };
    for (const [path, run] of [
      [TRAILERS, (d: ReturnType<typeof harness>["d"]) => d.listTrailers!()],
      [TRAILER_STATS, (d: ReturnType<typeof harness>["d"]) => d.getTrailerPositions!()],
    ] as const) {
      const e = await caught(run(harness({ [path]: [json(scope, 401)] }).d));
      expect(e.kind).toBe("licence");
      expect(e.message).not.toContain("Trailers read");
      expect((await caught(run(harness({ [path]: [json({ message: "invalid token" }, 401)] }).d))).kind).toBe("auth");
    }
  });

});

describe("Samsara driver: camera stills", () => {
  const MEDIA = "/cameras/media";
  const NOW5 = () => new Date("2026-11-14T15:05:00Z");
  const media = (o: Record<string, unknown> = {}) => ({
    vehicleId: "v1",
    input: "dashcamRoadFacing",
    mediaType: "image",
    triggerReason: "tripEndStill",
    startTime: "2026-11-14T13:30:00Z",
    endTime: "2026-11-14T13:30:00Z",
    availableAtTime: "2026-11-14T13:32:00Z",
    urlInfo: { url: "https://example.invalid/still/a.jpg", urlExpiryTime: "2026-11-15T01:32:00Z" },
    ...o,
  });
  const onePage = (data: unknown) => json({ data: Array.isArray(data) ? { media: data } : data, pagination: { endCursor: "", hasNextPage: false } });

  it("reads the fixture: keeps road-facing start and end stills, the latest per vehicle, drops the rest", async () => {
    const { d } = harness({ [MEDIA]: [json(fx("camera-media"))] }, { now: NOW5 });
    expect(await d.getCameraStills!({ vehicleIds: ["281474977000001", "281474977000002", "281474977000003"] })).toEqual([
      {
        externalId: "281474977000001",
        kind: "trip_end",
        takenAt: "2026-11-14T13:30:00.000Z",
        url: "https://example.invalid/still/2.jpg",
        urlExpiresAt: "2026-11-15T01:32:00.000Z",
      },
    ]);
  });

  it("asks for batches of 20 vehicles with a 23-hour window ending now", async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `v${i + 1}`);
    const { d, urls } = harness({ [MEDIA]: [onePage([media({ vehicleId: "v1" }), media({ vehicleId: "v21", triggerReason: "tripStartStill" })])] }, { now: NOW5 });
    const got = await d.getCameraStills!({ vehicleIds: [...ids, "v1", ""] });
    expect(urls()).toHaveLength(2);
    expect(urls()[0].searchParams.get("vehicleIds")).toBe(ids.slice(0, 20).join(","));
    expect(urls()[1].searchParams.get("vehicleIds")).toBe("v21");
    expect(urls()[1].searchParams.getAll("triggerReasons")).toEqual(["tripStartStill", "tripEndStill"]);
    expect(urls()[1].searchParams.get("inputs")).toBe("dashcamRoadFacing");
    expect(urls()[1].searchParams.get("mediaTypes")).toBe("image");
    for (const u of urls()) {
      expect(u.searchParams.get("endTime")).toBe("2026-11-14T15:05:00.000Z");
      expect(u.searchParams.get("startTime")).toBe("2026-11-13T16:05:00.000Z");
    }
    expect(got.map((s) => [s.externalId, s.kind])).toEqual([["v1", "trip_end"], ["v21", "trip_start"]]);
  });

  it("a batch answering media: null is empty, not an error; a mixed run keeps the other batch's stills", async () => {
    const ids = Array.from({ length: 21 }, (_, i) => `v${i + 1}`);
    const empty = json({ data: { media: null }, pagination: { hasNextPage: false, endCursor: "" } });
    const { d } = harness({ [MEDIA]: [empty, onePage([media({ vehicleId: "v21" })])] }, { now: NOW5 });
    expect((await d.getCameraStills!({ vehicleIds: ids })).map((s) => s.externalId)).toEqual(["v21"]);
    const only = harness({ [MEDIA]: [empty] });
    expect(await only.d.getCameraStills!({ vehicleIds: ["v1"] })).toEqual([]);
  });

  it("media: null is an empty page, but a data object without media (a renamed key) is bad_response, not zero stills", async () => {
    const page = (data: unknown) => json({ data, pagination: { hasNextPage: false, endCursor: "" } });
    expect(await harness({ [MEDIA]: [page({ media: null })] }).d.getCameraStills!({ vehicleIds: ["v1"] })).toEqual([]);
    for (const data of [{}, { medias: [media()] }, { items: [media()] }]) {
      expect((await caught(harness({ [MEDIA]: [page(data)] }).d.getCameraStills!({ vehicleIds: ["v1"] }))).kind, JSON.stringify(data)).toBe("bad_response");
    }
  });

  it("still refuses a body without a data object or with media of another type", async () => {
    for (const body of [{ pagination: { hasNextPage: false, endCursor: "" } }, { data: null, pagination: { hasNextPage: false, endCursor: "" } }, { data: { media: "x" }, pagination: { hasNextPage: false, endCursor: "" } }, { data: { media: {} }, pagination: { hasNextPage: false, endCursor: "" } }]) {
      expect((await caught(harness({ [MEDIA]: [json(body)] }).d.getCameraStills!({ vehicleIds: ["v1"] }))).kind).toBe("bad_response");
    }
  });

  it("accepts a realistic presigned link (long, %2F, = and &)", async () => {
    const url = `https://example.invalid/still/a.jpg?X-Amz-Credential=AKIAFAKE%2F20261114%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Signature=${"ab".repeat(600)}`;
    expect(url.length).toBeGreaterThan(1000);
    const { d } = harness({ [MEDIA]: [onePage([media({ urlInfo: { url, urlExpiryTime: "2026-11-15T01:32:00Z" } })])] }, { now: NOW5 });
    expect((await d.getCameraStills!({ vehicleIds: ["v1"] }))[0].url).toBe(url);
  });

  it("makes no call for no vehicles", async () => {
    const { d, urls } = harness({ [MEDIA]: [onePage([])] });
    expect(await d.getCameraStills!({ vehicleIds: [] })).toEqual([]);
    expect(urls()).toHaveLength(0);
  });

  it("drops a driver-facing, a video, a panic-button and an unrelated-type item, and one without urlInfo", async () => {
    const { d } = harness({
      [MEDIA]: [
        onePage({
          media: [
            media({ input: "dashcamDriverFacing" }),
            media({ vehicleId: "v2", mediaType: "video" }),
            media({ vehicleId: "v3", triggerReason: "panicButton" }),
            media({ vehicleId: "v4", urlInfo: undefined }),
            media({ vehicleId: "v5", urlInfo: { url: "https://example.invalid/x.jpg" } }),
            media({ vehicleId: "v6", urlInfo: { urlExpiryTime: "2026-11-15T01:32:00Z" } }),
            media({ vehicleId: "v7", startTime: "garbage" }),
            media({ vehicleId: "v8" }),
            media({ vehicleId: "other" }),
          ],
        }),
      ],
    });
    expect((await d.getCameraStills!({ vehicleIds: ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"] })).map((s) => s.externalId)).toEqual(["v8"]);
  });

  it("keeps the latest startTime per vehicle, also across pages", async () => {
    const { d, urls } = harness({
      [MEDIA]: [
        json({ data: { media: [media({ startTime: "2026-11-14T10:00:00Z", triggerReason: "tripStartStill" }), media({ startTime: "2026-11-14T12:00:00Z" })] }, pagination: { endCursor: "m1", hasNextPage: true } }),
        onePage([media({ startTime: "2026-11-14T11:00:00Z", urlInfo: { url: "https://example.invalid/late.jpg", urlExpiryTime: "2026-11-15T01:00:00Z" } })]),
      ],
    });
    const got = await d.getCameraStills!({ vehicleIds: ["v1"] });
    expect(got).toEqual([expect.objectContaining({ kind: "trip_end", takenAt: "2026-11-14T12:00:00.000Z" })]);
    expect(urls()[1].searchParams.get("after")).toBe("m1");
    expect(urls()[1].search).toMatch(/&inputs=dashcamRoadFacing&mediaTypes=image&triggerReasons=tripStartStill&triggerReasons=tripEndStill&after=m1$/);
  });

  it("a 401 naming a missing permission is licence; another 401 is auth", async () => {
    const scope = { message: "Token requires Cameras read permissions to call this endpoint" };
    expect((await caught(harness({ [MEDIA]: [json(scope, 401)] }).d.getCameraStills!({ vehicleIds: ["v1"] }))).kind).toBe("licence");
    expect((await caught(harness({ [MEDIA]: [json({ message: "invalid token" }, 401)] }).d.getCameraStills!({ vehicleIds: ["v1"] }))).kind).toBe("auth");
  });

  it("a read cut short is incomplete, and the token stays in the header", async () => {
    const cut = harness({ [MEDIA]: [json({ data: { media: [] }, pagination: { endCursor: "x", hasNextPage: true } }), json({ data: { media: [] }, pagination: { endCursor: "x", hasNextPage: true } })] });
    expect(await caught(cut.d.getCameraStills!({ vehicleIds: ["v1"] }))).toBeInstanceOf(TelematicsIncomplete);
    const ok = harness({ [MEDIA]: [onePage([])] });
    await ok.d.getCameraStills!({ vehicleIds: ["v1"] });
    expect(ok.urls()[0].href).not.toContain(TOKEN);
    expect((ok.calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("sends the server-side filters as repeated parameters, exactly", async () => {
    const { d, urls } = harness({ [MEDIA]: [onePage([])] }, { now: NOW5 });
    await d.getCameraStills!({ vehicleIds: ["v1", "v2"] });
    expect(urls()[0].search).toBe(
      "?vehicleIds=v1%2Cv2&startTime=2026-11-13T16%3A05%3A00.000Z&endTime=2026-11-14T15%3A05%3A00.000Z&inputs=dashcamRoadFacing&mediaTypes=image&triggerReasons=tripStartStill&triggerReasons=tripEndStill",
    );
  });

  it("accepts only data.media here, and data.media nowhere else", async () => {
    expect((await caught(harness({ [MEDIA]: [json({ data: [media()], pagination: { endCursor: "", hasNextPage: false } })] }).d.getCameraStills!({ vehicleIds: ["v1"] }))).kind).toBe("bad_response");
    const other = harness({ [VEHICLES]: [json({ data: { media: [{ id: "x" }] }, pagination: { endCursor: "", hasNextPage: false } })] });
    expect((await caught(other.d.listVehicles())).kind).toBe("bad_response");
  });
});

describe("Samsara driver: odometer history (0044)", () => {
  const HISTORY = "/fleet/vehicles/stats/history";

  it("reads the history fixture into the asked vehicle's readings in miles, dropping unreadable ones", async () => {
    const { d, urls } = harness({ [HISTORY]: [json(fx("stats-history-odometer"))] });
    const got = await d.getOdometerHistory!({ vehicleId: "281474977000001", start: "2026-11-20T07:00:00.000Z", end: "2026-11-20T17:30:00.000Z" });
    expect(got).toEqual([
      { at: "2026-11-20T08:00:00.000Z", miles: 100000, source: "obd" },
      { at: "2026-11-20T16:00:00.000Z", miles: 100500, source: "obd" },
      { at: "2026-11-20T08:01:00.000Z", miles: 99978.6, source: "gps" },
    ]);
    const u = urls().find((x) => x.pathname === HISTORY)!;
    expect(u.searchParams.get("vehicleIds")).toBe("281474977000001");
    expect(u.searchParams.get("types")).toBe("obdOdometerMeters,gpsOdometerMeters");
    expect(u.searchParams.get("startTime")).toBe("2026-11-20T07:00:00.000Z");
    expect(u.searchParams.get("endTime")).toBe("2026-11-20T17:30:00.000Z");
  });

  it("a vehicle id with a comma asks nothing", async () => {
    const { d, urls } = harness({});
    expect(await d.getOdometerHistory!({ vehicleId: "1,2", start: "2026-11-20T07:00:00Z", end: "2026-11-20T08:00:00Z" })).toEqual([]);
    expect(urls()).toEqual([]);
  });
});

describe("Samsara driver: requested camera stills (0052, colleague point 16)", () => {
  const MEDIA = "/cameras/media";
  const RETRIEVAL = "/cameras/media/retrieval";
  const NOW5 = () => new Date("2026-11-14T15:05:00Z");
  const media = (o: Record<string, unknown> = {}) => ({
    vehicleId: "v1",
    input: "dashcamRoadFacing",
    mediaType: "image",
    triggerReason: "api",
    startTime: "2026-11-14T15:00:00Z",
    urlInfo: { url: "https://example.invalid/still/r.jpg", urlExpiryTime: "2026-11-15T03:00:00Z" },
    ...o,
  });
  const onePage = (data: unknown[]) => json({ data: { media: data }, pagination: { endCursor: "", hasNextPage: false } });

  it("posts the retrieval of one road-facing image at the given time and returns its id", async () => {
    const { d, calls } = harness({ [RETRIEVAL]: [json({ data: { retrievalId: "r-123" } })] }, { now: NOW5 });
    expect(await d.requestCameraStill!({ vehicleId: "v1", at: "2026-11-14T15:04:00.000Z" })).toEqual({ retrievalId: "r-123" });
    expect(calls[0].url.pathname).toBe(RETRIEVAL);
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      vehicleId: "v1",
      startTime: "2026-11-14T15:04:00.000Z",
      endTime: "2026-11-14T15:04:00.000Z",
      inputs: ["dashcamRoadFacing"],
      mediaType: "image",
    });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("a token without the camera write scope is licence (403, or 401 naming the scope); no id is bad_response", async () => {
    const at = "2026-11-14T15:04:00.000Z";
    expect((await caught(harness({ [RETRIEVAL]: [json({ message: "forbidden" }, 403)] }).d.requestCameraStill!({ vehicleId: "v1", at }))).kind).toBe("licence");
    expect((await caught(harness({ [RETRIEVAL]: [json({ message: "invalid token" }, 401)] }).d.requestCameraStill!({ vehicleId: "v1", at }))).kind).toBe("auth");
    expect((await caught(harness({ [RETRIEVAL]: [json({ data: {} })] }).d.requestCameraStill!({ vehicleId: "v1", at }))).kind).toBe("bad_response");
    expect((await caught(harness({ [RETRIEVAL]: [json({}, 429)] }).d.requestCameraStill!({ vehicleId: "v1", at }))).kind).toBe("rate_limited");
  });

  it("keeps a road-facing image of any trigger as requested only from the request's time minus 60 s", async () => {
    const { d, urls } = harness(
      {
        [MEDIA]: [
          onePage([
            media({ vehicleId: "v1", startTime: "2026-11-14T14:58:59Z" }),
            media({ vehicleId: "v2", startTime: "2026-11-14T14:59:30Z", urlInfo: { url: "https://example.invalid/still/v2.jpg", urlExpiryTime: "2026-11-15T03:00:00Z" } }),
            media({ vehicleId: "v3", startTime: "2026-11-14T15:01:00Z" }),
          ]),
        ],
      },
      { now: NOW5 },
    );
    const got = await d.getCameraStills!({ vehicleIds: ["v1", "v2", "v3"], requestedSince: { v1: "2026-11-14T15:00:00Z", v2: "2026-11-14T15:00:00Z" } });
    expect(got).toEqual([{ externalId: "v2", kind: "requested", takenAt: "2026-11-14T14:59:30.000Z", url: "https://example.invalid/still/v2.jpg", urlExpiresAt: "2026-11-15T03:00:00.000Z" }]);
    // A batch with a request asks for every trigger; the trip filters are applied here.
    expect(urls()[0].search).not.toContain("triggerReasons");
  });
});
