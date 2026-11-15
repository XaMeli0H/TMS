// The MapKit JS token (Apple Maps on the live screen). Apple Maps is
// "configured" when APPLE_MAPS_TEAM_ID, APPLE_MAPS_KEY_ID and
// APPLE_MAPS_PRIVATE_KEY are all set and the key parses as a P-256 private
// key. The token is an ES256 JWT (JOSE signature: raw r||s), bound to the
// app's own origin, which comes from NEXT_PUBLIC_SITE_URL and never from a
// request header. No I/O; server code only (node:crypto). Never log, return
// or echo the key or the environment values.
import { createPrivateKey, sign, type KeyObject } from "node:crypto";

/** A token lives this long (seconds); the browser asks for a new one through authorizationCallback. */
export const TOKEN_TTL_S = 30 * 60;

export type AppleMapsConfig = { teamId: string; keyId: string; key: KeyObject; origin: string };

type Env = Partial<Record<string, string | undefined>>;

/** The PEM text as it may sit in an env file: real newlines or literal `\n`. */
export function normalizePem(raw: string): string {
  return raw.replace(/\\r/g, "").replace(/\\n/g, "\n").trim();
}

function parseKey(raw: string): KeyObject | null {
  try {
    const key = createPrivateKey({ key: normalizePem(raw), format: "pem" });
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    return key;
  } catch {
    return null;
  }
}

/** The site's origin (`https://host[:port]`), or null for a missing or non-http address. */
export function siteOrigin(siteUrl: string | undefined): string | null {
  if (!siteUrl?.trim()) return null;
  try {
    const u = new URL(siteUrl.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * The Apple Maps configuration, or null when any part is missing, blank or
 * unusable (the key does not parse, the site address is not http(s)).
 */
export function appleMapsConfig(env: Env = process.env): AppleMapsConfig | null {
  const teamId = env.APPLE_MAPS_TEAM_ID?.trim();
  const keyId = env.APPLE_MAPS_KEY_ID?.trim();
  const raw = env.APPLE_MAPS_PRIVATE_KEY;
  if (!teamId || !keyId || !raw?.trim()) return null;
  const origin = siteOrigin(env.NEXT_PUBLIC_SITE_URL);
  if (!origin) return null;
  const key = parseKey(raw);
  return key ? { teamId, keyId, key, origin } : null;
}

/** Whether the live screen should try Apple Maps (no key material leaves this module). */
export function appleMapsConfigured(env: Env = process.env): boolean {
  return appleMapsConfig(env) !== null;
}

const b64url = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");

/** A signed MapKit JS token; `nowS` (seconds since the epoch) is for tests. */
export function signMapKitToken(c: AppleMapsConfig, nowS: number = Math.floor(Date.now() / 1000)): string {
  const header = { alg: "ES256", kid: c.keyId, typ: "JWT" };
  const claims = { iss: c.teamId, iat: nowS, exp: nowS + TOKEN_TTL_S, origin: c.origin, scope: "mapkit_js" };
  const input = `${b64url(header)}.${b64url(claims)}`;
  const signature = sign("sha256", Buffer.from(input, "utf8"), { key: c.key, dsaEncoding: "ieee-p1363" });
  return `${input}.${signature.toString("base64url")}`;
}
