// Samsara driver: vehicles, live positions (vehicle stats feed) and HOS clocks.
// Written from https://developers.samsara.com (checked 2026-11-14) and proven
// on the fixtures in ./fixtures/samsara; see the README there for the pages.
//
// Rules this file keeps:
// - The token travels only in the Authorization header. It is never put in a
//   URL, an error, a log line or anything returned. Errors leave as
//   TelematicsError with the kind (and HTTP status) only, never a body.
// - Requests go only to an allow-listed host (./hosts), with redirect "error",
//   no-store and a timeout bounded by TELEMATICS_FETCH_TIMEOUT_MS and the deadline.
// - One bounded wait on 429, never a retry loop. Every pager has a page cap and
//   stops on an empty or repeated cursor and at the deadline.
// - Samsara reports metres and milliseconds; they are converted here.

import { TELEMATICS_FETCH_TIMEOUT_MS, type Deadline } from "./budget";
import type { DriverContext } from "./driver";
import { TelematicsError } from "./errors";
import { samsaraBaseUrl } from "./hosts";
import { metersToMiles, msToMinutes, normalizeHeading } from "./units";
import type {
  CapabilityState,
  DutyStatus,
  PositionsPage,
  TelematicsConfig,
  TelematicsDriver,
  TelematicsHosClock,
  TelematicsPosition,
  TelematicsVehicle,
} from "./types";

export const MAX_FEED_PAGES = 20;
export const MAX_LIST_PAGES = 20;

const VEHICLES_PATH = "/fleet/vehicles";
const FEED_PATH = "/fleet/vehicles/stats/feed";
const SNAPSHOT_PATH = "/fleet/vehicles/stats";
const CLOCKS_PATH = "/fleet/hos/clocks";
/** The feed takes at most 3 types. */
const FEED_TYPES = "gps,obdOdometerMeters,gpsOdometerMeters";
const LIST_LIMIT = "512";
/** Longest Retry-After the driver waits out itself; longer goes back to the caller. */
const MAX_RETRY_WAIT_SEC = 5;
const DEFAULT_RETRY_AFTER_SEC = 1;
/** A token is visible ASCII only; anything else cannot be a header value. */
const TOKEN_SHAPE = /^[\x21-\x7e]+$/;

const DUTY_STATUS: Record<string, DutyStatus> = {
  offDuty: "off_duty",
  sleeperBed: "sleeper_berth",
  driving: "driving",
  onDuty: "on_duty",
  yardMove: "yard_move",
  personalConveyance: "personal_conveyance",
};

type Obj = Record<string, unknown>;

interface Page {
  data: unknown[];
  endCursor: string;
  hasNextPage: boolean;
  /** The response's Date header as ISO, if it had a valid one. */
  date: string | null;
}

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function obj(v: unknown): Obj {
  return isObj(v) ? v : {};
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** A finite number, also from a numeric string (units.ts refuses strings). */
function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s === "" ? null : s;
}

/** Samsara ids are strings; accept a number too. */
function idOf(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return str(v);
}

function timeOf(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** Retry-After in seconds: a number (Samsara sends fractions such as 0.40235) or an HTTP date. */
function parseRetryAfter(v: string | null, now: Date): number | null {
  if (v === null) return null;
  const s = v.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const t = Date.parse(s);
  return Number.isFinite(t) ? Math.max(0, (t - now.getTime()) / 1000) : null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Frees an unread body without waiting: the cancel promise of a tee'd
 * (cloned) body settles only when every branch is cancelled.
 */
function discard(res: Response): void {
  try {
    res.body?.cancel().catch(() => undefined);
  } catch {
    // Nothing to free.
  }
}

/** Latest item of a `[{ time, ... }]` series by time, for items `pick` accepts. */
function latest<T>(series: unknown, pick: (item: Obj) => T | null): { at: number; value: T } | null {
  let best: { at: number; value: T } | null = null;
  for (const raw of arr(series)) {
    const item = obj(raw);
    const at = timeOf(item.time);
    if (at === null) continue;
    const value = pick(item);
    if (value === null) continue;
    if (!best || at >= best.at) best = { at, value };
  }
  return best;
}

interface GpsFix {
  lat: number;
  lng: number;
  headingDeg: number | null;
  speedMph: number | null;
  locatedAt: string;
  label: string | null;
}

function gpsFix(p: Obj): GpsFix | null {
  const lat = num(p.latitude);
  const lng = num(p.longitude);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const speed = num(p.speedMilesPerHour);
  return {
    lat,
    lng,
    headingDeg: normalizeHeading(num(p.headingDegrees)),
    speedMph: speed !== null && speed >= 0 ? speed : null,
    locatedAt: p.time as string,
    label: str(obj(p.reverseGeo).formattedLocation) ?? str(obj(p.address).name),
  };
}

function meters(item: Obj): number | null {
  const v = num(item.value);
  return v !== null && v >= 0 ? v : null;
}

type Latest<T> = { at: number; value: T } | null;

function newer<T>(a: Latest<T>, b: Latest<T>): Latest<T> {
  if (!a) return b;
  if (!b) return a;
  return b.at >= a.at ? b : a;
}

export function createSamsaraDriver(
  config: TelematicsConfig,
  ctx: Required<Pick<DriverContext, "token">> & DriverContext,
): TelematicsDriver {
  // Both checks run before any request can be made.
  const base = samsaraBaseUrl(config);
  const token = ctx.token;
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) throw new TelematicsError("auth");
  const fetchFn = ctx.fetch ?? globalThis.fetch;
  const sleep = ctx.sleep ?? defaultSleep;
  const now = ctx.now ?? (() => new Date());

  async function send(href: string, deadline?: Deadline): Promise<Response> {
    const timeoutMs = deadline
      ? Math.max(1, Math.min(TELEMATICS_FETCH_TIMEOUT_MS, deadline.remainingMs()))
      : TELEMATICS_FETCH_TIMEOUT_MS;
    try {
      return await fetchFn(href, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      // Network failure, timeout or refused redirect. The original error is
      // dropped on purpose: its message may quote a header or a URL.
      throw new TelematicsError("unavailable");
    }
  }

  /** One GET with the error mapping and at most one wait on 429. Returns the parsed JSON body. */
  async function request(
    path: string,
    params: Record<string, string>,
    deadline?: Deadline,
  ): Promise<{ body: unknown; date: string | null }> {
    const url = new URL(path, base);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (url.origin !== base) throw new TelematicsError("bad_response");

    let res = await send(url.href, deadline);
    if (res.status === 429) {
      const said = parseRetryAfter(res.headers.get("retry-after"), now());
      const waitSec = said ?? DEFAULT_RETRY_AFTER_SEC;
      const waitMs = Math.ceil(waitSec * 1000);
      discard(res);
      const fits = !deadline || deadline.remainingMs() > waitMs;
      if (waitSec > MAX_RETRY_WAIT_SEC || !fits) {
        throw new TelematicsError("rate_limited", { status: 429, retryAfterSec: said ?? undefined });
      }
      await sleep(waitMs);
      res = await send(url.href, deadline);
      if (res.status === 429) {
        const again = parseRetryAfter(res.headers.get("retry-after"), now());
        discard(res);
        throw new TelematicsError("rate_limited", { status: 429, retryAfterSec: again ?? undefined });
      }
    }

    const status = res.status;
    if (status < 200 || status > 299) {
      discard(res);
      if (status === 401) throw new TelematicsError("auth", { status });
      if (status === 403) throw new TelematicsError("licence", { status });
      if (status >= 500) throw new TelematicsError("unavailable", { status });
      throw new TelematicsError("bad_response", { status });
    }

    let text: string;
    try {
      text = await res.text();
    } catch {
      throw new TelematicsError("unavailable");
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new TelematicsError("bad_response", { status });
    }
    const dateAt = timeOf(res.headers.get("date"));
    return { body, date: dateAt === null ? null : new Date(dateAt).toISOString() };
  }

  /** A list or feed page: `data` must be an array and `pagination` an object. */
  async function getPage(path: string, params: Record<string, string>, deadline?: Deadline): Promise<Page> {
    const { body, date } = await request(path, params, deadline);
    if (!isObj(body) || !Array.isArray(body.data) || !isObj(body.pagination)) {
      throw new TelematicsError("bad_response");
    }
    const endCursor = body.pagination.endCursor;
    return {
      data: body.data,
      endCursor: typeof endCursor === "string" ? endCursor : "",
      hasNextPage: body.pagination.hasNextPage === true,
      date,
    };
  }

  /**
   * Reads pages from `start` until the provider says there is no next page,
   * the cursor is empty or repeats, the page cap is hit or the deadline passes.
   * Returns the last non-empty cursor seen (else `start`).
   */
  async function walk(
    path: string,
    params: Record<string, string>,
    start: string | null,
    maxPages: number,
    deadline: Deadline | undefined,
    onPage: (p: Page) => void,
  ): Promise<string | null> {
    let cursor = start;
    for (let i = 0; i < maxPages; i++) {
      if (deadline?.expired()) break;
      const page = await getPage(path, cursor ? { ...params, after: cursor } : params, deadline);
      onPage(page);
      if (page.endCursor === "") break; // nothing to continue from; keep the previous cursor
      const repeated = page.endCursor === cursor;
      cursor = page.endCursor;
      if (repeated || !page.hasNextPage) break;
    }
    return cursor;
  }

  async function listVehicles(): Promise<TelematicsVehicle[]> {
    const byId = new Map<string, TelematicsVehicle>();
    await walk(VEHICLES_PATH, { limit: LIST_LIMIT }, null, MAX_LIST_PAGES, undefined, (page) => {
      for (const raw of page.data) {
        const v = obj(raw);
        const externalId = idOf(v.id);
        if (!externalId || byId.has(externalId)) continue;
        byId.set(externalId, {
          externalId,
          name: str(v.name) ?? "",
          vin: str(v.vin)?.toUpperCase() ?? null,
          plate: str(v.licensePlate),
        });
      }
    });
    return [...byId.values()];
  }

  async function getPositions(opts?: { after?: string | null; deadline?: Deadline }): Promise<PositionsPage> {
    const after = opts?.after || null;
    const deadline = opts?.deadline;
    type Acc = { gps: Latest<GpsFix>; obd: Latest<number>; gpsOdo: Latest<number> };
    let acc = new Map<string, Acc>();
    let pagesRead = 0;
    const onPage = (page: Page) => {
      pagesRead++;
      for (const raw of page.data) {
        const v = obj(raw);
        const id = idOf(v.id);
        if (!id) continue;
        const prev = acc.get(id) ?? { gps: null, obd: null, gpsOdo: null };
        acc.set(id, {
          gps: newer(prev.gps, latest(v.gps, gpsFix)),
          obd: newer(prev.obd, latest(v.obdOdometerMeters, meters)),
          gpsOdo: newer(prev.gpsOdo, latest(v.gpsOdometerMeters, meters)),
        });
      }
    };

    let cursor: string | null;
    try {
      cursor = await walk(FEED_PATH, { types: FEED_TYPES }, after, MAX_FEED_PAGES, deadline, onPage);
    } catch (e) {
      // A stored cursor the feed refuses (expired, or from another org):
      // start again once from the latest stats. Not confirmed in the docs.
      if (!(after && pagesRead === 0 && e instanceof TelematicsError && e.status === 400)) throw e;
      acc = new Map();
      cursor = await walk(FEED_PATH, { types: FEED_TYPES }, null, MAX_FEED_PAGES, deadline, onPage);
    }

    const positions: TelematicsPosition[] = [];
    for (const [externalId, a] of acc) {
      if (!a.gps) continue; // no usable fix: no position at all
      const odometer = a.obd ?? a.gpsOdo;
      positions.push({
        externalId,
        ...a.gps.value,
        odometerMi: odometer ? metersToMiles(odometer.value) : null,
      });
    }
    return { positions, cursor };
  }

  async function getHosClocks(opts?: { deadline?: Deadline }): Promise<TelematicsHosClock[]> {
    const byDriver = new Map<string, TelematicsHosClock>();
    await walk(CLOCKS_PATH, { limit: LIST_LIMIT }, null, MAX_LIST_PAGES, opts?.deadline, (page) => {
      // Clocks carry no timestamp of their own: the response time stands in.
      const capturedAt = page.date ?? now().toISOString();
      for (const raw of page.data) {
        const c = obj(raw);
        const driver = obj(c.driver);
        const externalDriverId = idOf(driver.id);
        if (!externalDriverId || byDriver.has(externalDriverId)) continue;
        const status = obj(c.currentDutyStatus).hosStatusType;
        const clocks = obj(c.clocks);
        byDriver.set(externalDriverId, {
          externalDriverId,
          driverName: str(driver.name) ?? "",
          externalVehicleId: idOf(obj(c.currentVehicle).id),
          // "" when the driver app is disconnected; unknown values too.
          dutyStatus: (typeof status === "string" && Object.hasOwn(DUTY_STATUS, status) && DUTY_STATUS[status]) || "unknown",
          driveRemainingMin: msToMinutes(num(obj(clocks.drive).driveRemainingDurationMs)),
          shiftRemainingMin: msToMinutes(num(obj(clocks.shift).shiftRemainingDurationMs)),
          cycleRemainingMin: msToMinutes(num(obj(clocks.cycle).cycleRemainingDurationMs)),
          capturedAt,
        });
      }
    });
    return [...byDriver.values()];
  }

  /** "available" if the probe succeeds, "not_licensed" on 403; anything else throws. */
  async function probe(run: () => Promise<unknown>): Promise<CapabilityState> {
    try {
      await run();
      return "available";
    } catch (e) {
      if (e instanceof TelematicsError && e.kind === "licence") return "not_licensed";
      throw e;
    }
  }

  async function checkCapabilities() {
    // 403 on vehicles is not a state: without vehicles nothing works.
    const vehicles = (await listVehicles()).length;
    const gps = await probe(async () => {
      try {
        await getPage(SNAPSHOT_PATH, { types: "gps" });
      } catch (e) {
        // The snapshot path is not certain; the feed is what sync uses anyway.
        if (!(e instanceof TelematicsError && e.status === 404)) throw e;
        await getPage(FEED_PATH, { types: FEED_TYPES });
      }
    });
    // A licence gap may also answer with empty data: that reads as available, zero clocks.
    const hos = await probe(() => getPage(CLOCKS_PATH, { limit: "1" }));
    return { vehicles, gps, hos };
  }

  return { listVehicles, getPositions, getHosClocks, checkCapabilities };
}
