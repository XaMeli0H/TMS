// Sanitises a user-supplied redirect target (`?next=`). Every redirect to a
// value that came from the user goes through here (spec 5.4).
//
// `startsWith("/") && !startsWith("//")` is not enough: browsers read `/\` as
// `//` (protocol-relative, another host), and `/.//evil.com` or `/%2e//evil.com`
// collapse into `//evil.com` only after normalisation. So the path is resolved
// against a fixed origin and both the origin and the normalised path are checked.
const BASE = "https://tms.internal";
/** Longer input is refused outright: no real path is this long, and it keeps parsing cheap. */
const MAX_LENGTH = 2000;

export function safeNextPath(raw: unknown, fallback = "/"): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LENGTH) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  try {
    const u = new URL(raw, BASE);
    if (u.origin !== BASE) return fallback;
    const path = u.pathname + u.search + u.hash;
    if (path.startsWith("//") || path.startsWith("/\\")) return fallback;
    return path;
  } catch {
    return fallback;
  }
}
