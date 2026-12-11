// Samsara driver: vehicles, live positions (vehicle stats feed), HOS clocks,
// the latest fuel level and engine state (vehicle stats snapshot), the trailers
// and their latest GPS points (trailer list and trailer stats snapshot), and
// the latest road-facing camera stills (camera media).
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
//   stops on an empty or repeated cursor and at the deadline. The reads that
//   must be complete (trailers, trailer points, camera stills) go through
//   walkAll: a walk cut short there (the deadline, the page cap, a repeated
//   cursor, a missing one while more pages follow) throws TelematicsIncomplete
//   instead of returning part of the list.
// - A feed request cut off by the run's deadline after at least one page keeps
//   the pages read and their cursor (a backlog longer than one run still
//   advances); cut off before any page, or by the 10 s timeout, it throws.
// - Samsara reports metres and milliseconds; they are converted here.

import { deadlineIn, SYNC_BUDGET_MS, TELEMATICS_FETCH_TIMEOUT_MS, type Deadline } from "./budget";
import type { DriverContext } from "./driver";
import { TelematicsError } from "./errors";
import { samsaraBaseUrl } from "./hosts";
import { FUTURE_TOLERANCE_MS, metersToMiles, msToMinutes, normalizeHeading } from "./units";
import { TelematicsIncomplete, type OdometerReading } from "./types";
import type {
  CameraRefusal,
  CameraRetrieval,
  CapabilityState,
  DutyStatus,
  EngineState,
  PositionsPage,
  TelematicsConfig,
  TelematicsCameraStill,
  TelematicsDriver,
  TelematicsHosClock,
  TelematicsPosition,
  TelematicsTrailer,
  TelematicsTrailerPosition,
  TelematicsVehicle,
  TelematicsVitals,
} from "./types";

export const MAX_FEED_PAGES = 20;
export const MAX_LIST_PAGES = 20;

const VEHICLES_PATH = "/fleet/vehicles";
const FEED_PATH = "/fleet/vehicles/stats/feed";
const SNAPSHOT_PATH = "/fleet/vehicles/stats";
const TRAILERS_PATH = "/fleet/trailers";
// 0044, checked 2026-12-01 on https://developers.samsara.com/reference/getvehiclestatshistory:
// startTime and endTime (RFC 3339) and types (comma-separated, at most 3) are required, vehicleIds
// comma-separated; each type is an array of { time, value } (meters for the odometers); paged by
// pagination.endCursor / hasNextPage. The page states no time-window or vehicle-count limit.
const HISTORY_PATH = "/fleet/vehicles/stats/history";
const ODOMETER_TYPES = "obdOdometerMeters,gpsOdometerMeters";
/** Beta endpoint; the probe of 2026-11-29 found gps with the same fields as a vehicle's. */
const TRAILER_STATS_PATH = "/beta/fleet/trailers/stats";
const CAMERA_MEDIA_PATH = "/cameras/media";
/** 0052: the media retrieval a "Request new photo" posts. */
const CAMERA_RETRIEVAL_PATH = "/cameras/media/retrieval";
/** 0052: a requested image may be stamped a little before the request (the camera's clock, the rounding of `at`). */
const REQUEST_SLACK_MS = 60_000;
/** The media call takes at most 20 vehicle ids and a window of at most one day. */
const CAMERA_BATCH = 20;
const CAMERA_WINDOW_MS = 23 * 3_600_000;
/**
 * Server-side filters. vehicleIds is one comma list, which the server splits; these must repeat
 * (inputs=a&inputs=b: a comma list here is refused with a 400). The allow-list below stays as the second layer.
 */
const CAMERA_FILTERS = { inputs: ["dashcamRoadFacing"], mediaTypes: ["image"], triggerReasons: ["tripStartStill", "tripEndStill"] };
/** One retrieval names one image; a longer answer is not read past this. */
const RETRIEVAL_ITEMS = 20;
const STILL_KIND: Record<string, TelematicsCameraStill["kind"]> = { tripStartStill: "trip_start", tripEndStill: "trip_end" };
const CLOCKS_PATH = "/fleet/hos/clocks";
/** The feed takes at most 3 types. */
const FEED_TYPES = "gps,obdOdometerMeters,gpsOdometerMeters";
/** The snapshot takes the same types; fuel and engine are one snapshot, so no cursor is kept. */
const VITALS_TYPES = "fuelPercents,engineStates";
const LIST_LIMIT = "512";
/** Longest Retry-After the driver waits out itself; longer goes back to the caller. */
const MAX_RETRY_WAIT_SEC = 5;
const DEFAULT_RETRY_AFTER_SEC = 1;
/** Upper bound of a Retry-After passed on: a broken header must not suspend sync for years. */
export const MAX_RETRY_AFTER_SEC = 300;
/** A 429 wait must leave at least this much of the deadline for the retry. */
const RETRY_HEADROOM_MS = 2_000;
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

const ENGINE_STATE: Record<string, EngineState> = { off: "off", on: "on", idle: "idle" };

type Obj = Record<string, unknown>;
/** Query parameters; an array value is sent as a repeated parameter. */
type Params = Record<string, string | string[]>;
/** Finds a page's items in its body, or null when the body has none. */
type ItemPicker = (body: Obj) => unknown[] | null;
const ARRAY_DATA: ItemPicker = (b) => (Array.isArray(b.data) ? b.data : null);
/** The camera media list nests its items one level down: `data.media` (null: no items; missing: not an answer we can read). */
const MEDIA_ITEMS: ItemPicker = (b) => {
  if (!isObj(b.data)) return null;
  // A batch with no stills answers `media: null` (probe of 2026-11-29), not `[]`: an empty page.
  if (b.data.media === null) return [];
  // A missing key is no empty page: a renamed field must surface as bad_response, not as "no stills".
  return Array.isArray(b.data.media) ? b.data.media : null;
};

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

/** A non-negative decimal number of seconds (Samsara sends fractions such as 0.40235). */
const RETRY_AFTER_SECONDS = /^(\d+(\.\d*)?|\.\d+)$/;
/** Anything that looks like a bare number, signed or not: never read as a date. */
const BARE_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
/** HTTP date (IMF-fixdate), e.g. "Sat, 14 Nov 2026 15:02:03 GMT". */
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * Retry-After in seconds, capped at MAX_RETRY_AFTER_SEC: seconds when it is a
 * non-negative decimal, an HTTP date only when it is one and not a bare
 * number. Anything else, and a negative delay, counts as absent (null).
 */
function parseRetryAfter(v: string | null, now: Date): number | null {
  if (v === null) return null;
  const s = v.trim();
  let sec: number | null = null;
  if (RETRY_AFTER_SECONDS.test(s)) {
    sec = Number(s);
  } else if (!BARE_NUMBER.test(s) && HTTP_DATE.test(s)) {
    const t = Date.parse(s);
    if (Number.isFinite(t)) sec = (t - now.getTime()) / 1000;
  }
  if (sec === null || !Number.isFinite(sec) || sec < 0) return null;
  return Math.min(sec, MAX_RETRY_AFTER_SEC);
}

/**
 * A request cut off because the run's deadline ran out (not the 10-second
 * per-request timeout). Still an `unavailable` TelematicsError to every caller;
 * only the feed walk tells it apart, to keep the pages it has already read.
 */
class DeadlineCut extends TelematicsError {
  constructor() {
    super("unavailable");
  }
}

/** The request's timeout was the deadline's remainder, and the deadline has now run out. */
function cutByDeadline(deadline: Deadline | undefined, boundByDeadline: boolean): boolean {
  return boundByDeadline && deadline !== undefined && deadline.expired();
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

/** A 401 body of at most this many characters is read to tell a missing scope from a bad token. */
const SCOPE_BODY_MAX = 2_000;
/** Seen 2026-11-15: "Token requires ELD Compliance Settings (US) read permissions to call this endpoint". */
const SCOPE_MESSAGE = /^Token requires .{1,200} permissions? to call this endpoint/;

/** Whether a 401 says the token is valid but lacks this endpoint's permission. Never throws; the body is not kept. */
async function lacksScope(res: Response): Promise<boolean> {
  try {
    const text = await res.text();
    if (text.length > SCOPE_BODY_MAX) return false;
    const body: unknown = JSON.parse(text);
    const message = typeof body === "object" && body !== null ? (body as { message?: unknown }).message : null;
    return typeof message === "string" && SCOPE_MESSAGE.test(message);
  } catch {
    return false;
  }
}

/** Latest item of a `[{ time, ... }]` series by time, for items `pick` accepts. */
function latest<T>(series: unknown, pick: (item: Obj, at: number) => T | null): { at: number; value: T } | null {
  let best: { at: number; value: T } | null = null;
  for (const raw of arr(series)) {
    const item = obj(raw);
    const at = timeOf(item.time);
    if (at === null) continue;
    const value = pick(item, at);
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

/**
 * A usable fix, or null. Dropped: missing or out-of-range coordinates, exactly
 * 0,0 (a device without a GPS lock), and a time more than 4 minutes ahead of
 * `nowMs` (a device clock fault). Dropped fixes still advance the cursor.
 */
function gpsFix(p: Obj, at: number, nowMs: number): GpsFix | null {
  const lat = num(p.latitude);
  const lng = num(p.longitude);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  if (at > nowMs + FUTURE_TOLERANCE_MS) return null;
  const speed = num(p.speedMilesPerHour);
  return {
    lat,
    lng,
    headingDeg: normalizeHeading(num(p.headingDegrees)),
    speedMph: speed !== null && speed >= 0 ? speed : null,
    locatedAt: new Date(at).toISOString(),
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

/**
 * Samsara-only options on top of DriverContext. They pass through
 * createDriver's spread of the context unchanged.
 * - `retryRateLimit` (default true, the sync's behaviour): wait out a short
 *   429 once and retry. The settings screen passes false: a 429 is reported
 *   at once as rate_limited, with the Retry-After it said (Task 6 fix round 2).
 */
export interface SamsaraOptions {
  retryRateLimit?: boolean;
}

export function createSamsaraDriver(
  config: TelematicsConfig,
  ctx: Required<Pick<DriverContext, "token">> & DriverContext & SamsaraOptions,
): TelematicsDriver {
  // Both checks run before any request can be made.
  const base = samsaraBaseUrl(config);
  const token = ctx.token;
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) throw new TelematicsError("auth");
  const fetchFn = ctx.fetch ?? globalThis.fetch;
  const sleep = ctx.sleep ?? defaultSleep;
  const retryRateLimit = ctx.retryRateLimit !== false;
  const now = ctx.now ?? (() => new Date());
  /** No call runs without a deadline: the caller's, else a whole sync budget from now. */
  const budget = (d: Deadline | undefined): Deadline => d ?? deadlineIn(SYNC_BUDGET_MS, () => now().getTime());

  /** Whether a request sent now gets the deadline's remainder as its timeout (less than the per-request one). */
  const boundBy = (deadline?: Deadline) => deadline !== undefined && deadline.remainingMs() < TELEMATICS_FETCH_TIMEOUT_MS;

  async function send(href: string, deadline?: Deadline, body?: unknown): Promise<{ res: Response; bound: boolean }> {
    const timeoutMs = deadline
      ? Math.max(1, Math.min(TELEMATICS_FETCH_TIMEOUT_MS, deadline.remainingMs()))
      : TELEMATICS_FETCH_TIMEOUT_MS;
    const bound = boundBy(deadline);
    try {
      const res = await fetchFn(href, {
        method: body === undefined ? "GET" : "POST",
        headers:
          body === undefined
            ? { Authorization: `Bearer ${token}`, Accept: "application/json" }
            : { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { res, bound };
    } catch {
      // Network failure, timeout or refused redirect. The original error is
      // dropped on purpose: its message may quote a header or a URL.
      if (cutByDeadline(deadline, bound)) throw new DeadlineCut();
      throw new TelematicsError("unavailable");
    }
  }

  /**
   * One GET (or, with `post`, one POST of that JSON body) with the error mapping and at most one
   * wait on 429; a POST is never sent twice (a 429 is rate_limited at once). Returns the parsed JSON body.
   */
  async function request(
    path: string,
    params: Params,
    deadline?: Deadline,
    post?: unknown,
  ): Promise<{ body: unknown; date: string | null }> {
    const url = new URL(path, base);
    // An array is a repeated parameter (a=1&a=2), the only form Samsara's list filters accept.
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, x);
      else url.searchParams.set(k, v);
    }
    if (url.origin !== base) throw new TelematicsError("bad_response");

    let { res, bound } = await send(url.href, deadline, post);
    if (res.status === 429 && post !== undefined) {
      discard(res);
      throw new TelematicsError("rate_limited", { status: 429, retryAfterSec: parseRetryAfter(res.headers.get("retry-after"), now()) ?? undefined });
    }
    if (res.status === 429) {
      const said = parseRetryAfter(res.headers.get("retry-after"), now());
      const waitSec = said ?? DEFAULT_RETRY_AFTER_SEC;
      const waitMs = Math.ceil(waitSec * 1000);
      discard(res);
      // The retry needs time too: never wait into the last RETRY_HEADROOM_MS.
      const fits = !deadline || deadline.remainingMs() - waitMs >= RETRY_HEADROOM_MS;
      if (!retryRateLimit || waitSec > MAX_RETRY_WAIT_SEC || !fits) {
        throw new TelematicsError("rate_limited", { status: 429, retryAfterSec: said ?? undefined });
      }
      await sleep(waitMs);
      ({ res, bound } = await send(url.href, deadline));
      if (res.status === 429) {
        const again = parseRetryAfter(res.headers.get("retry-after"), now());
        discard(res);
        throw new TelematicsError("rate_limited", { status: 429, retryAfterSec: again ?? undefined });
      }
    }

    const status = res.status;
    if (status < 200 || status > 299) {
      // Samsara answers 401, not 403, when a valid token lacks one endpoint's scope.
      if (status === 401 && (await lacksScope(res))) throw new TelematicsError("licence", { status });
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
      // The body read shares the request's timeout signal.
      if (cutByDeadline(deadline, bound)) throw new DeadlineCut();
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

  /** A list or feed page: `pagination` must be an object and the items (by default `data`, an array) are what `pick` finds. */
  async function getPage(path: string, params: Params, deadline?: Deadline, pick: ItemPicker = ARRAY_DATA): Promise<Page> {
    const { body, date } = await request(path, params, deadline);
    const items = isObj(body) ? pick(body) : null;
    if (!isObj(body) || items === null || !isObj(body.pagination)) {
      throw new TelematicsError("bad_response");
    }
    const endCursor = body.pagination.endCursor;
    return {
      data: items,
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
    params: Params,
    start: string | null,
    maxPages: number,
    deadline: Deadline | undefined,
    onPage: (p: Page) => void,
    keepOnCut = false,
    pick: ItemPicker = ARRAY_DATA,
  ): Promise<string | null> {
    let cursor = start;
    for (let i = 0; i < maxPages; i++) {
      if (deadline?.expired()) break;
      let page: Page;
      try {
        page = await getPage(path, cursor ? { ...params, after: cursor } : params, deadline, pick);
      } catch (e) {
        // The run's deadline cut off a later page: keep the pages already read
        // and their cursor, so a backlog longer than one run still advances.
        if (keepOnCut && i > 0 && e instanceof DeadlineCut) break;
        throw e;
      }
      onPage(page);
      if (page.endCursor === "") break; // nothing to continue from; keep the previous cursor
      const repeated = page.endCursor === cursor;
      cursor = page.endCursor;
      if (repeated || !page.hasNextPage) break;
    }
    return cursor;
  }

  async function listVehicles(opts?: { deadline?: Deadline }): Promise<TelematicsVehicle[]> {
    const byId = new Map<string, TelematicsVehicle>();
    await walk(VEHICLES_PATH, { limit: LIST_LIMIT }, null, MAX_LIST_PAGES, budget(opts?.deadline), (page) => {
      for (const raw of page.data) {
        const v = obj(raw);
        const externalId = idOf(v.id);
        if (!externalId || byId.has(externalId)) continue;
        const make = str(v.make);
        const model = str(v.model);
        const year = num(v.year);
        byId.set(externalId, {
          externalId,
          name: str(v.name) ?? "",
          vin: str(v.vin)?.toUpperCase() ?? null,
          plate: str(v.licensePlate),
          ...(make !== null ? { make } : {}),
          ...(model !== null ? { model } : {}),
          ...(year !== null && Number.isInteger(year) ? { year } : {}),
        });
      }
    });
    return [...byId.values()];
  }

  async function getPositions(opts?: { after?: string | null; deadline?: Deadline }): Promise<PositionsPage> {
    const after = opts?.after || null;
    const deadline = budget(opts?.deadline);
    const nowMs = now().getTime();
    const fix = (p: Obj, at: number) => gpsFix(p, at, nowMs);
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
          gps: newer(prev.gps, latest(v.gps, fix)),
          obd: newer(prev.obd, latest(v.obdOdometerMeters, meters)),
          gpsOdo: newer(prev.gpsOdo, latest(v.gpsOdometerMeters, meters)),
        });
      }
    };

    let cursor: string | null;
    try {
      cursor = await walk(FEED_PATH, { types: FEED_TYPES }, after, MAX_FEED_PAGES, deadline, onPage, true);
    } catch (e) {
      // A stored cursor the feed refuses (expired, or from another org): start
      // again once from the latest stats. The docs do not say which 4xx that
      // is, so any 4xx but 401, 403 and 429 counts. A cursorless call that
      // fails the same way still throws.
      const refused =
        e instanceof TelematicsError && e.kind === "bad_response" && e.status !== null && e.status >= 400 && e.status <= 499;
      if (!(after && pagesRead === 0 && refused)) throw e;
      acc = new Map();
      cursor = await walk(FEED_PATH, { types: FEED_TYPES }, null, MAX_FEED_PAGES, deadline, onPage, true);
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
    await walk(CLOCKS_PATH, { limit: LIST_LIMIT }, null, MAX_LIST_PAGES, budget(opts?.deadline), (page) => {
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

  /**
   * Latest fuel level and engine state of each vehicle, from the stats
   * snapshot. A part without a readable time (fuel: also without a number,
   * engine: also without an Off/On/Idle value, any case) is dropped; an item
   * without an id or with no part left is not listed. The fuel value stays as
   * sent: sync-plan rounds and range-checks it.
   */
  async function getVitals(opts?: { deadline?: Deadline }): Promise<TelematicsVitals[]> {
    const byId = new Map<string, TelematicsVitals>();
    await walk(SNAPSHOT_PATH, { types: VITALS_TYPES }, null, MAX_LIST_PAGES, budget(opts?.deadline), (page) => {
      for (const raw of page.data) {
        const v = obj(raw);
        const externalId = idOf(v.id);
        if (!externalId || byId.has(externalId)) continue;
        const fuelItem = obj(v.fuelPercent);
        const fuelAt = timeOf(fuelItem.time);
        const percent = num(fuelItem.value);
        const engineItem = obj(v.engineState);
        const engineAt = timeOf(engineItem.time);
        const engineName = str(engineItem.value)?.toLowerCase();
        const state = engineName !== undefined && Object.hasOwn(ENGINE_STATE, engineName) ? ENGINE_STATE[engineName] : null;
        const fuel = fuelAt !== null && percent !== null ? { percent, at: new Date(fuelAt).toISOString() } : null;
        const engine = engineAt !== null && state !== null ? { state, at: new Date(engineAt).toISOString() } : null;
        if (fuel === null && engine === null) continue;
        byId.set(externalId, { externalId, fuel, engine });
      }
    });
    return [...byId.values()];
  }

  /**
   * Walks every page or throws TelematicsIncomplete: a deadline that cut the
   * walk (before the first page, between pages or inside one), the page cap, a
   * repeated cursor or a missing cursor on a page that says more follows. The
   * callers link and show trailers (and camera stills), which a partial list would get wrong.
   */
  async function walkAll(path: string, params: Params, deadline: Deadline, onPage: (p: Page) => void, pick: ItemPicker = ARRAY_DATA): Promise<void> {
    let last: Page | null = null;
    try {
      await walk(path, params, null, MAX_LIST_PAGES, deadline, (p) => {
        last = p;
        onPage(p);
      }, false, pick);
    } catch (e) {
      if (e instanceof DeadlineCut) throw new TelematicsIncomplete();
      throw e;
    }
    if (last === null || (last as Page).hasNextPage) throw new TelematicsIncomplete();
  }

  async function listTrailers(opts?: { deadline?: Deadline }): Promise<TelematicsTrailer[]> {
    const byId = new Map<string, TelematicsTrailer>();
    await walkAll(TRAILERS_PATH, { limit: LIST_LIMIT }, budget(opts?.deadline), (page) => {
      for (const raw of page.data) {
        const t = obj(raw);
        const externalId = idOf(t.id);
        if (!externalId || byId.has(externalId)) continue;
        byId.set(externalId, { externalId, name: str(t.name) ?? "" });
      }
    });
    return [...byId.values()];
  }

  /**
   * Latest GPS point of each trailer, from the trailer stats snapshot. The
   * point is read with the vehicle fix's guards (finite, in range, not 0/0,
   * readable time, not from the future); a trailer without a usable one is
   * not listed.
   */
  async function getTrailerPositions(opts?: { deadline?: Deadline }): Promise<TelematicsTrailerPosition[]> {
    const nowMs = now().getTime();
    const byId = new Map<string, TelematicsTrailerPosition>();
    const fixOf = (g: Obj, at: number) => gpsFix(g, at, nowMs);
    await walkAll(TRAILER_STATS_PATH, { types: "gps" }, budget(opts?.deadline), (page) => {
      for (const raw of page.data) {
        const t = obj(raw);
        const externalId = idOf(t.id);
        if (!externalId || byId.has(externalId)) continue;
        // The snapshot sends gps as one object; an array of timed fixes is read as its latest usable one.
        let fix: GpsFix | null;
        if (Array.isArray(t.gps)) fix = latest(t.gps, fixOf)?.value ?? null;
        else {
          const gps = obj(t.gps);
          const at = timeOf(gps.time);
          fix = at === null ? null : fixOf(gps, at);
        }
        if (!fix) continue;
        byId.set(externalId, { externalId, name: str(t.name) ?? "", ...fix });
      }
    });
    return [...byId.values()];
  }

  /**
   * The latest road-facing still of each given vehicle from the last 23 hours.
   * Kept only: input dashcamRoadFacing, media type image, trigger tripStartStill
   * or tripEndStill, with a readable start time and a link and its expiry time
   * (anything else, a driver-facing still above all, is dropped here). Vehicles
   * go in batches of 20; a batch cut short throws TelematicsIncomplete.
   */
  async function getCameraStills(opts: { vehicleIds: readonly string[]; requestedSince?: Readonly<Record<string, string>>; deadline?: Deadline }): Promise<TelematicsCameraStill[]> {
    const deadline = budget(opts.deadline);
    const ids = [...new Set(opts.vehicleIds.filter((id) => id !== "" && !id.includes(",")))];
    const endMs = now().getTime();
    const startTime = new Date(endMs - CAMERA_WINDOW_MS).toISOString();
    const endTime = new Date(endMs).toISOString();
    const byId = new Map<string, { at: number; still: TelematicsCameraStill }>();
    for (let i = 0; i < ids.length; i += CAMERA_BATCH) {
      const batch = new Set(ids.slice(i, i + CAMERA_BATCH));
      // 0052: a vehicle with an open photo request takes a road-facing image of any trigger taken
      // from its request's time minus REQUEST_SLACK_MS on, as "requested"; such a batch asks for every trigger.
      const since = new Map<string, number>();
      for (const id of batch) {
        const t = timeOf(opts.requestedSince?.[id]);
        if (t !== null) since.set(id, t - REQUEST_SLACK_MS);
      }
      const filters = since.size > 0 ? { inputs: CAMERA_FILTERS.inputs, mediaTypes: CAMERA_FILTERS.mediaTypes } : CAMERA_FILTERS;
      await walkAll(CAMERA_MEDIA_PATH, { vehicleIds: [...batch].join(","), startTime, endTime, ...filters }, deadline, (page) => {
        for (const raw of page.data) {
          const m = obj(raw);
          const externalId = idOf(m.vehicleId);
          if (externalId === null || !batch.has(externalId)) continue;
          if (m.input !== "dashcamRoadFacing" || m.mediaType !== "image") continue;
          const at = timeOf(m.startTime);
          const trip = typeof m.triggerReason === "string" && Object.hasOwn(STILL_KIND, m.triggerReason) ? STILL_KIND[m.triggerReason] : null;
          const from = since.get(externalId);
          const kind = from !== undefined && at !== null && at >= from ? "requested" : trip;
          if (kind === null) continue;
          const urlInfo = obj(m.urlInfo);
          const url = str(urlInfo.url);
          const expires = timeOf(urlInfo.urlExpiryTime);
          if (at === null || url === null || expires === null) continue;
          const prev = byId.get(externalId);
          if (prev && prev.at > at) continue;
          byId.set(externalId, { at, still: { externalId, kind, takenAt: new Date(at).toISOString(), url, urlExpiresAt: new Date(expires).toISOString() } });
        }
      }, MEDIA_ITEMS);
    }
    return [...byId.values()].map((v) => v.still);
  }

  /** 0052: asks the camera for one road-facing image at `at`; the image arrives later through getCameraStills. */
  async function requestCameraStill(opts: { vehicleId: string; at: string; deadline?: Deadline }): Promise<{ retrievalId: string }> {
    const { body } = await request(
      CAMERA_RETRIEVAL_PATH,
      {},
      budget(opts.deadline),
      { vehicleId: opts.vehicleId, startTime: opts.at, endTime: opts.at, inputs: ["dashcamRoadFacing"], mediaType: "image" },
    );
    const id = str(obj(obj(body).data).retrievalId);
    if (id === null || id.length > 200) throw new TelematicsError("bad_response");
    return { retrievalId: id };
  }

  /**
   * One request of requestCameraStill, read by its own id (the same read scope as the media list).
   * Samsara uploads the closest frame it has, so the image's time may be earlier than the request:
   * the id, not the time, says it is the asked one. Only this vehicle's road-facing image counts.
   * An available image with a link is the answer; otherwise it is pending while anything is pending
   * or nothing readable is listed, and refused once every item is final without an image.
   */
  async function getCameraRetrieval(opts: { retrievalId: string; vehicleId: string; deadline?: Deadline }): Promise<CameraRetrieval> {
    const { body } = await request(CAMERA_RETRIEVAL_PATH, { retrievalId: opts.retrievalId }, budget(opts.deadline));
    const media = obj(obj(body).data).media;
    let pending = false;
    let refusal: CameraRefusal | null = null;
    let best: { at: number; still: TelematicsCameraStill } | null = null;
    for (const raw of Array.isArray(media) ? media.slice(0, RETRIEVAL_ITEMS) : []) {
      const m = obj(raw);
      if (idOf(m.vehicleId) !== opts.vehicleId || m.input !== "dashcamRoadFacing" || m.mediaType !== "image") continue;
      if (m.status === "available") {
        const at = timeOf(m.startTime);
        const urlInfo = obj(m.urlInfo);
        const url = str(urlInfo.url);
        const expires = timeOf(urlInfo.urlExpiryTime);
        // Available without a readable time or link: not usable yet, asked again later.
        if (at === null || url === null || expires === null) pending = true;
        else if (!best || at > best.at) best = { at, still: { externalId: opts.vehicleId, kind: "requested", takenAt: new Date(at).toISOString(), url, urlExpiresAt: new Date(expires).toISOString() } };
      } else if (m.status === "failed") refusal = "upload_failed";
      else if (m.status === "invalid" || m.status === "unavailable") refusal ??= "no_footage";
      else pending = true;
    }
    if (best) return { state: "available", still: best.still };
    if (pending || refusal === null) return { state: "pending" };
    return { state: "refused", reason: refusal };
  }

  /** The vehicle's odometer readings in the window, OBD and GPS, in miles (unreadable times and values dropped). */
  async function getOdometerHistory(opts: { vehicleId: string; start: string; end: string; deadline?: Deadline }): Promise<OdometerReading[]> {
    if (opts.vehicleId === "" || opts.vehicleId.includes(",")) return [];
    const out: OdometerReading[] = [];
    const series = (list: unknown, source: OdometerReading["source"]) => {
      for (const raw of arr(list)) {
        const item = obj(raw);
        const at = timeOf(item.time);
        const miles = metersToMiles(meters(item));
        if (at !== null && miles !== null) out.push({ at: new Date(at).toISOString(), miles, source });
      }
    };
    await walkAll(HISTORY_PATH, { vehicleIds: opts.vehicleId, startTime: opts.start, endTime: opts.end, types: ODOMETER_TYPES }, budget(opts.deadline), (page) => {
      for (const raw of page.data) {
        const v = obj(raw);
        if (idOf(v.id) !== opts.vehicleId) continue;
        series(v.obdOdometerMeters, "obd");
        series(v.gpsOdometerMeters, "gps");
      }
    });
    return out;
  }

  /** "available" if the probe succeeds, "not_licensed" on 403; anything else throws. */
  async function probe(deadline: Deadline, run: () => Promise<unknown>): Promise<CapabilityState> {
    // Out of time: the report would be a guess, so it is not made.
    if (deadline.expired()) throw new TelematicsError("unavailable");
    try {
      await run();
      return "available";
    } catch (e) {
      if (e instanceof TelematicsError && e.kind === "licence") return "not_licensed";
      throw e;
    }
  }

  async function checkCapabilities(opts?: { deadline?: Deadline }) {
    const deadline = budget(opts?.deadline);
    // 403 on vehicles is not a state: without vehicles nothing works.
    const vehicles = (await listVehicles({ deadline })).length;
    const gps = await probe(deadline, async () => {
      try {
        await getPage(SNAPSHOT_PATH, { types: "gps" }, deadline);
      } catch (e) {
        // The snapshot path is not certain; the feed is what sync uses anyway.
        if (!(e instanceof TelematicsError && e.status === 404)) throw e;
        await getPage(FEED_PATH, { types: FEED_TYPES }, deadline);
      }
    });
    // A licence gap may also answer with empty data: that reads as available, zero clocks.
    const hos = await probe(deadline, () => getPage(CLOCKS_PATH, { limit: "1" }, deadline));
    return { vehicles, gps, hos };
  }

  return { listVehicles, getPositions, getHosClocks, getVitals, listTrailers, getTrailerPositions, getCameraStills, requestCameraStill, getCameraRetrieval, getOdometerHistory, checkCapabilities };
}
