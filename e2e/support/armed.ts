// The rule of e2e/support/global-setup.ts, pure (unit-tested in
// src/lib/qa/e2e-armed.test.ts): which marker, if any, proves that the app
// server under test runs with the outbound block of this run.

/** What the preload (block-external.mjs) writes once it has wrapped fetch. */
export type ArmedMarker = { nonce: string; pid: number; argv: string[]; at: string };

/** A nonce the config makes (a UUID); anything else is never accepted. */
export const NONCE_SHAPE = /^[A-Za-z0-9-]{16,64}$/;

/**
 * The marker of the running server this run must test: written with this
 * run's nonce by a live process whose command is Next's own `next start` on
 * `port` (`<…>/next start -p <port>`), not a wrapper such as npx or npm. Null
 * when there is none: the suite must not run.
 */
export function armedServer(markers: readonly ArmedMarker[], nonce: string, port: string, isAlive: (pid: number) => boolean): ArmedMarker | null {
  if (!NONCE_SHAPE.test(nonce)) return null;
  for (const m of markers) {
    if (m.nonce !== nonce || !Array.isArray(m.argv)) continue;
    const [bin, cmd, flag, p] = m.argv;
    if (!/(^|[\\/])next(\.js)?$/.test(bin ?? "") || cmd !== "start") continue;
    if (!((flag === "-p" || flag === "--port") && p === port)) continue;
    if (isAlive(m.pid)) return m;
  }
  return null;
}
