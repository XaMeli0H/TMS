/** Reachable without a session; matched on whole path segments (`/login/x` yes, `/loginx` no). */
const PUBLIC_PREFIXES = ["/login", "/auth"];
const DEV_PREFIX = "/dev";

/** Development tools (the /dev/ui gallery) exist only when NODE_ENV is exactly development or test. Anything else, undefined included, behaves like production. */
export function devToolsEnabled(nodeEnv: string | undefined): boolean {
  return nodeEnv === "development" || nodeEnv === "test";
}

export function isPublicPath(pathname: string, nodeEnv: string | undefined): boolean {
  const prefixes = devToolsEnabled(nodeEnv) ? [...PUBLIC_PREFIXES, DEV_PREFIX] : PUBLIC_PREFIXES;
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
