// Closed allow-list of Samsara API hosts. The base URL comes from stored
// configuration, so it is checked here (and again by the driver) before any
// request: an attacker who can edit the config must not be able to point the
// token-carrying request anywhere else.
//
// Hosts: "Servers" of https://developers.samsara.com/reference/listvehicles
// (US, EU, Canada), checked 2026-11-14.

import { TelematicsError } from "./errors";
import type { TelematicsConfig } from "./types";

export const SAMSARA_HOSTS = ["api.samsara.com", "api.eu.samsara.com", "api.ca.samsara.com"] as const;

const DEFAULT_BASE_URL = "https://api.samsara.com";

/**
 * Raw shape: `https://` + a bare host name (letters, digits, dots, hyphens:
 * no user, password, port, percent-escape or backslash) + an optional `/`.
 */
const RAW_SHAPE = /^https:\/\/([A-Za-z0-9.-]+)\/?$/;

/** Allowed host of a base URL, lowercased; null when the value is not allowed. */
function allowedHost(v: string): string | null {
  const m = RAW_SHAPE.exec(v);
  if (!m) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (url.pathname !== "/" || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  // Exact comparison: a trailing dot or any extra label is a different host.
  if (host !== m[1].toLowerCase()) return null;
  return (SAMSARA_HOSTS as readonly string[]).includes(host) ? host : null;
}

/** Empty means "use the default host"; anything else must be an allowed host and nothing more. */
export function validSamsaraBaseUrl(v: string): boolean {
  return v === "" || allowedHost(v) !== null;
}

/** Canonical origin to call (`https://<host>`); throws bad_response for a value outside the list. */
export function samsaraBaseUrl(c: TelematicsConfig): string {
  const v = c.baseUrl ?? "";
  if (v === "") return DEFAULT_BASE_URL;
  const host = allowedHost(v);
  if (!host) throw new TelematicsError("bad_response");
  return `https://${host}`;
}
