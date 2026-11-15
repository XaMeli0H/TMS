// What an edit changed, for the audit trail ("Changed status from Active to
// Needs repair"). Pure.

const norm = (v: unknown): unknown => (v === "" || v === undefined ? null : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

/** The keys of `after` whose value differs from `before`; "" and a missing value count as null. */
export function diffValues(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, to] of Object.entries(after)) {
    const from = Object.hasOwn(before, k) ? before[k] : null;
    if (!same(from, to)) out[k] = { from: norm(from), to: norm(to) };
  }
  return out;
}
