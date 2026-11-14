/** Reachable without a session; matched on whole path segments (`/login/x` yes, `/loginx` no). */
const PUBLIC_PREFIXES = ["/login", "/auth"];
/**
 * Reachable without a session as these exact paths only (no prefix, no
 * trailing slash), in production too: the telematics cron route carries no
 * session and checks its own shared secret.
 */
const PUBLIC_EXACT = new Set(["/api/telematics/sync"]);
const DEV_PREFIX = "/dev";

/** Development tools (the /dev/ui gallery) exist only when NODE_ENV is exactly development or test. Anything else, undefined included, behaves like production. */
export function devToolsEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development" || nodeEnv === "test";
}

export function isPublicPath(pathname: string, nodeEnv: string | undefined): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  const prefixes = devToolsEnabled(nodeEnv) ? [...PUBLIC_PREFIXES, DEV_PREFIX] : PUBLIC_PREFIXES;
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
