// The one door to Apple's Maps Server API on the server: the access token
// (exchanged from the signed server token and cached), the daily call budget,
// the 429 back-off and the host allow-list, shared by road miles (etas),
// address search and directions. Nothing here throws to the caller: every
// failure is { ok: false, status }. All state is this process's memory (each
// server instance has its own).
//
// Apple facts (developer.apple.com, Apple Maps Server API, checked 2026-11-15):
//   * GET https://maps-api.apple.com/v1/token with `Authorization: Bearer
//     <server token>` answers { accessToken, expiresInSeconds }; the server
//     token is an ES256 JWT with scope "server_api" (apple-token.ts).
//   * Other endpoints take `Authorization: Bearer <accessToken>`.
//   * 400, 401, 429 (daily quota of 25,000 service calls per team, shared
//     with MapKit JS), 500. A Retry-After header is not documented: it is
//     honoured when present, else 5 minutes.
import "server-only";
import { appleKeyConfig, signServerToken, type AppleKeyConfig } from "./apple-token";

export type Env = Partial<Record<string, string | undefined>>;

/** Closed allow-list: no request carrying an Apple token goes anywhere else. */
export const APPLE_MAPS_HOSTS = ["maps-api.apple.com"] as const;
const BASE = "https://maps-api.apple.com";

export const DEFAULT_REQUEST_TIMEOUT_MS = 2000;
export const DEFAULT_BACKOFF_MS = 5 * 60_000;
/**
 * Calls to Apple (token and every endpoint) this process makes per UTC day at
 * most; past it every call is "daily_budget" until the next UTC day. A safety
 * net under the team's 25,000 daily service calls, which MapKit JS shares.
 */
export const DEFAULT_DAILY_CALLS = 20_000;
const DAY_MS = 86_400_000;
/** An access token is renewed this long before Apple says it expires. */
const TOKEN_MARGIN_MS = 60_000;

/** `TMS_ROAD_ETA`: "apple" (default, blank or unset) or "off"; any other value is "off" (nothing leaves the server). */
export function roadEtaMode(env: Env = process.env): "apple" | "off" {
  const v = env.TMS_ROAD_ETA?.trim().toLowerCase();
  return !v || v === "apple" ? "apple" : "off";
}

/** The signing key when server Apple calls are on and Apple is configured, else null. */
export function roadEtaConfig(env: Env = process.env): AppleKeyConfig | null {
  return roadEtaMode(env) === "apple" ? appleKeyConfig(env) : null;
}

/** One switch for every server Apple call (road miles, search, directions): `TMS_ROAD_ETA=off` or no keys. */
export function appleServerEnabled(env: Env = process.env): boolean {
  return roadEtaConfig(env) !== null;
}

/** True only for an https URL on an allowed host, without user, password or port. */
export function isAppleUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && (APPLE_MAPS_HOSTS as readonly string[]).includes(u.hostname);
  } catch {
    return false;
  }
}

export interface AppleCallOptions {
  fetch?: typeof fetch;
  /** Milliseconds since the epoch: token expiry, back-off, the UTC day. */
  now?: () => number;
  env?: Env;
  /** The caller's budget: aborting it aborts the request. */
  signal?: AbortSignal;
  requestTimeoutMs?: number;
  /** Apple calls per UTC day for this process (default DEFAULT_DAILY_CALLS). */
  dailyCalls?: number;
}

/** status: "off", "429", "daily_budget", "timeout", "network", "host", "bad_body" or the HTTP code. */
export type AppleResult = { ok: true; body: unknown } | { ok: false; status: string };

let access: { token: string; expiresAt: number } | null = null;
let accessInFlight: Promise<TokenResult> | null = null;
let backoffUntil = 0;
let spent = { day: -1, calls: 0 };

/** Forget the access token, the back-off and the daily count (tests; resetRoadMilesState calls it). */
export function resetAppleClientState(): void {
  access = null;
  accessInFlight = null;
  backoffUntil = 0;
  spent = { day: -1, calls: 0 };
}

/** True while a 429 back-off is running. */
export function appleBackingOff(t: number): boolean {
  return t < backoffUntil;
}

type Ctx = { config: AppleKeyConfig; fetch: typeof fetch; now: () => number; signal?: AbortSignal; requestTimeoutMs: number; dailyCalls: number };

class DailyBudgetSpent extends Error {}
class HostRefused extends Error {}

function retryAfterMs(h: string | null, t: number): number {
  if (!h) return DEFAULT_BACKOFF_MS;
  const s = Number(h.trim());
  if (Number.isFinite(s) && s >= 0) return s * 1000;
  const at = Date.parse(h);
  return Number.isNaN(at) ? DEFAULT_BACKOFF_MS : Math.max(0, at - t);
}

function back429(res: Response, t: number): void {
  backoffUntil = Math.max(backoffUntil, t + retryAfterMs(res.headers.get("retry-after"), t));
}

const reason = (e: unknown) =>
  e instanceof DailyBudgetSpent
    ? "daily_budget"
    : e instanceof HostRefused
      ? "host"
      : e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")
        ? "timeout"
        : "network";

/** A GET to Apple: allowed host only, no redirects, its own timeout inside the caller's budget. */
async function appleGet(c: Ctx, path: string, query: Record<string, string> | null, bearer: string): Promise<Response> {
  const url = `${BASE}${path}${query ? `?${new URLSearchParams(query).toString()}` : ""}`;
  if (!isAppleUrl(url)) throw new HostRefused();
  const day = Math.floor(c.now() / DAY_MS);
  if (spent.day !== day) spent = { day, calls: 0 };
  if (spent.calls >= c.dailyCalls) throw new DailyBudgetSpent();
  spent.calls++;
  const timeout = AbortSignal.timeout(c.requestTimeoutMs);
  return c.fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${bearer}` },
    redirect: "error",
    cache: "no-store",
    signal: c.signal ? AbortSignal.any([c.signal, timeout]) : timeout,
  });
}

type TokenResult = { token: string } | { status: string };

/** A cached access token, or a new one from /v1/token; a failure status when Apple refuses or fails. */
async function accessToken(c: Ctx): Promise<TokenResult> {
  if (access && c.now() < access.expiresAt - TOKEN_MARGIN_MS) return { token: access.token };
  if (!accessInFlight) {
    accessInFlight = (async (): Promise<TokenResult> => {
      try {
        const res = await appleGet(c, "/v1/token", null, signServerToken(c.config, Math.floor(c.now() / 1000)));
        if (res.status === 429) back429(res, c.now());
        if (res.status !== 200) return { status: String(res.status) };
        const body = (await res.json().catch(() => null)) as { accessToken?: unknown; expiresInSeconds?: unknown } | null;
        const token = body?.accessToken;
        const ttl = body?.expiresInSeconds;
        if (typeof token !== "string" || !token || typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0) return { status: "bad_body" };
        access = { token, expiresAt: c.now() + ttl * 1000 };
        return { token };
      } catch (e) {
        return { status: reason(e) };
      } finally {
        accessInFlight = null;
      }
    })();
  }
  return accessInFlight;
}

/**
 * One GET to Apple's Maps Server API (path from the root, e.g. "/v1/etas").
 * Never throws. "off" when server calls are off or Apple is not configured;
 * "429" during a back-off; a 401 drops the cached access token.
 */
export async function appleCall(path: string, query: Record<string, string>, o: AppleCallOptions = {}): Promise<AppleResult> {
  try {
    const config = roadEtaConfig(o.env ?? process.env);
    if (!config) return { ok: false, status: "off" };
    const c: Ctx = {
      config,
      fetch: o.fetch ?? globalThis.fetch,
      now: o.now ?? Date.now,
      signal: o.signal,
      requestTimeoutMs: o.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      dailyCalls: o.dailyCalls ?? DEFAULT_DAILY_CALLS,
    };
    if (!isAppleUrl(`${BASE}${path}`)) return { ok: false, status: "host" };
    if (appleBackingOff(c.now())) return { ok: false, status: "429" };
    const got = await accessToken(c);
    if ("status" in got) return { ok: false, status: got.status };
    let res: Response;
    try {
      res = await appleGet(c, path, query, got.token);
    } catch (e) {
      return { ok: false, status: reason(e) };
    }
    if (res.status === 429) {
      back429(res, c.now());
      return { ok: false, status: "429" };
    }
    if (res.status === 401) access = null;
    if (res.status !== 200) return { ok: false, status: String(res.status) };
    try {
      return { ok: true, body: await res.json() };
    } catch {
      return { ok: false, status: "bad_body" };
    }
  } catch {
    return { ok: false, status: "network" };
  }
}
