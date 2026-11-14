// Builds a link to the same page with some query keys changed: the list state
// (tab, sort, filters, page) and the open record (`id`) live in the URL (spec 5.7).
// Pure, safe to import from client components.

/** `pathname` with `current` changed by `patch`: a string sets the key (replacing every value), null removes it. */
export function withParams(
  pathname: string,
  current: URLSearchParams | Record<string, string | string[] | undefined>,
  patch: Record<string, string | null>,
): string {
  const q = new URLSearchParams();
  if (current instanceof URLSearchParams) {
    for (const [k, v] of current) q.append(k, v);
  } else {
    for (const [k, v] of Object.entries(current)) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [v]) q.append(k, one);
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return s ? `${pathname}?${s}` : pathname;
}
