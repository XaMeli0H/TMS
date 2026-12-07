/** Reachable without a session; matched on whole path segments (`/login/x` yes, `/loginx` no). */
const PUBLIC_PREFIXES = ["/login", "/auth"];
/**
 * Reachable without a session as these exact paths only (no prefix, no
 * trailing slash), in production too: the telematics cron route carries no
 * session and checks its own shared secret.
 */
const PUBLIC_EXACT = new Set(["/api/telematics/sync", "/api/notifications/sweep"]);
const DEV_PREFIX = "/dev";
/**
 * The driver upload link (Phase 4, task 5): its page /u/<token> and its two
 * routes /api/u/<token>/start and /confirm, one path segment for the token and
 * nothing deeper. The token is the credential; the page and the routes check
 * it themselves (src/lib/documents/driver-upload.ts). Never sent to /login:
 * the redirect would carry the token in its `next`.
 */
const DRIVER_LINK = /^\/(?:u\/[^/]+|api\/u\/[^/]+\/(?:start|confirm))$/;

/** Anything under /u or /api/u, in any letter case: the driver link's area. */
const DRIVER_AREA = /^\/(?:api\/)?u(?:\/|$)/i;

/**
 * A path in the driver link's area (/u, /api/u, any letter case) that is not
 * one of the three admitted shapes (Phase 4 review, ruling 5). The proxy
 * answers it 404 with no redirect: a mistyped link may carry the token, which
 * a redirect to /login would copy into `next=` and into access logs.
 */
export function isRefusedDriverPath(pathname: string): boolean {
  return DRIVER_AREA.test(pathname) && !DRIVER_LINK.test(pathname);
}

/** Development tools (the /dev/ui gallery) exist only when NODE_ENV is exactly development or test. Anything else, undefined included, behaves like production. */
export function devToolsEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development" || nodeEnv === "test";
}

export function isPublicPath(pathname: string, nodeEnv: string | undefined): boolean {
  if (PUBLIC_EXACT.has(pathname) || DRIVER_LINK.test(pathname)) return true;
  const prefixes = devToolsEnabled(nodeEnv) ? [...PUBLIC_PREFIXES, DEV_PREFIX] : PUBLIC_PREFIXES;
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
