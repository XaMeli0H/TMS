import "server-only";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { createAdminClient } from "@/lib/supabase/admin";

// Sign-in limiter. signIn runs on the Next server, so Auth's own per-IP limit
// sees the server's address and becomes one bucket for everybody; this limiter
// keys on the visitor instead. Table and functions are in migration 0001b and
// reachable only with the service key.
//
// Reserve-then-release: before Auth is asked, login_attempt_reserve atomically
// (advisory locks per IP and per pair) counts the window and inserts a row for
// this attempt, or refuses. A wrong password keeps the row as the recorded
// failure; success clears the pair; anything else releases the row by id.

export const LOGIN_LIMIT = { windowMs: 15 * 60 * 1000, perPair: 8, perIp: 40 } as const;

/** Start of the counting window. `windowMs` is a parameter so tests can shorten it. */
export function windowStart(now: Date, windowMs: number = LOGIN_LIMIT.windowMs): Date {
  return new Date(now.getTime() - windowMs);
}

/** SHA-256 of the lower-cased, trimmed email: the table never holds the address itself. */
export function emailKey(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

const UNKNOWN_IP = "unknown";

/** Eight 16-bit groups of an IPv6 address that isIP() already accepted (`::`, embedded IPv4 tail). */
function ipv6Groups(addr: string): number[] | null {
  let s = addr.toLowerCase();
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number);
    s = `${s.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (x: string) => (x === "" ? [] : x.split(":").map((g) => parseInt(g, 16)));
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  const groups = [...head, ...new Array<number>(Math.max(fill, 0)).fill(0), ...rest];
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

/**
 * The limiter key for the visitor: the first hop of x-forwarded-for, normalised.
 * - IPv4 as is (a port is dropped); IPv4-mapped IPv6 (`::ffff:a.b.c.d`) becomes that IPv4 address.
 * - Any other IPv6 address becomes its /64 prefix (`2001:db8:1:2::/64`, lower case, groups without
 *   leading zeros): one subscriber or VPS usually holds a whole /64, so per-address keys would let
 *   it rotate through fresh "IPs". Brackets, ports and zone ids are dropped.
 * - Missing or malformed: one constant key.
 * The header is trustworthy only behind the hosting platform's proxy, which sets it; reached
 * directly, a client can write anything there.
 */
export function clientIp(headers: { get(name: string): string | null }): string {
  let v = headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  if (!v || v.length > 100) return UNKNOWN_IP;
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(v);
  if (bracketed) v = bracketed[1];
  else if (/^[\d.]+:\d{1,5}$/.test(v)) v = v.slice(0, v.lastIndexOf(":"));
  v = v.replace(/%.*$/, "");

  const family = isIP(v);
  if (family === 4) return v;
  if (family !== 6) return UNKNOWN_IP;
  const g = ipv6Groups(v);
  if (!g) return UNKNOWN_IP;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff].join(".");
  }
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}

export type LoginKey = { emailHash: string; ip: string };
export type Reservation = { ok: true; id: string } | { ok: false; limit: "pair" | "ip" };

/** Reserves this attempt, or reports the limit that refuses it. A database failure throws: the caller fails closed. */
export async function reserveLoginAttempt(key: LoginKey, now = new Date()): Promise<Reservation> {
  const { data, error } = await createAdminClient()
    .rpc("login_attempt_reserve", {
      p_email_hash: key.emailHash,
      p_ip: key.ip,
      p_since: windowStart(now).toISOString(),
      p_pair_limit: LOGIN_LIMIT.perPair,
      p_ip_limit: LOGIN_LIMIT.perIp,
    })
    .single<{ attempt_id: string | null; refused: "pair" | "ip" | null }>();
  if (error || !data) throw new Error(`login limiter unavailable: ${error?.message ?? "no row"}`);
  if (data.refused) return { ok: false, limit: data.refused };
  if (!data.attempt_id) throw new Error("login limiter returned neither an id nor a refusal");
  return { ok: true, id: data.attempt_id };
}

/** The attempt never reached a credential check (outage, Auth's 429, an exception): give it back. */
export async function releaseLoginAttempt(id: string): Promise<void> {
  const { error } = await createAdminClient().rpc("login_attempt_release", { p_attempt_id: id });
  if (error) console.error("[auth] could not release a sign-in reservation:", error.message);
}

/** A successful sign-in forgets the pair's attempts, its own reservation included. */
export async function clearLoginFailures(key: LoginKey): Promise<void> {
  const { error } = await createAdminClient().rpc("login_failures_clear", { p_email_hash: key.emailHash, p_ip: key.ip });
  if (error) console.error("[auth] could not clear failed sign-ins:", error.message);
}
