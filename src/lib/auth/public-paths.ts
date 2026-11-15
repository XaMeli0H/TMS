/** Reachable without a session; matched on whole path segments (`/login/x` yes, `/loginx` no). */
const PUBLIC_PREFIXES = ["/login", "/auth"];
/**
 * Reachable without a session as these exact paths only (no prefix, no
 * trailing slash), in production too: the telematics cron route carries no
 * session and checks its own shared secret.
 */
const PUBLIC_EXACT = new Set(["/api/telematics/sync"]);
const DEV_PREFIX = "/dev";
/**
 * The driver upload link (Phase 4, task 5): its page /u/<token> and its two
 * routes /api/u/<token>/start and /confirm, one path segment for the token and
 * nothing deeper. The token is the credential; the page and the routes check
 * it themselves (src/lib/documents/driver-upload.ts). Never sent to /login:
 * the redirect would carry the token in its `next`.
 */
const DRIVER_LINK = /^\/(?:u\/[^/]+|api\/u\/[^/]+\/(?:start|confirm))$/;

/** Development tools (the /dev/ui gallery) exist only when NODE_ENV is exactly development or test. Anything else, undefined included, behaves like production. */
export function devToolsEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development" || nodeEnv === "test";
}

export function isPublicPath(pathname: string, nodeEnv: string | undefined): boolean {
  if (PUBLIC_EXACT.has(pathname) || DRIVER_LINK.test(pathname)) return true;
  const prefixes = devToolsEnabled(nodeEnv) ? [...PUBLIC_PREFIXES, DEV_PREFIX] : PUBLIC_PREFIXES;
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
