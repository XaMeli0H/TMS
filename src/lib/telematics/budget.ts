// Time budget of a telematics sync (ported from KEPwise).
//
// A sync route has a hard wall-clock limit. It checks the deadline before each
// room and each provider page, so a slow provider can never eat the time and
// leave the run without a record. Each outbound call also has its own timeout.

/** Timeout of one outbound provider request. */
export const TELEMATICS_FETCH_TIMEOUT_MS = 10_000;
/** Whole budget of one sync run across all rooms. */
export const SYNC_BUDGET_MS = 50_000;
/** Do not start another room with less than this left. */
export const ROOM_HEADROOM_MS = 25_000;

export interface Deadline {
  /** Time is up: start no new room or page. */
  expired(): boolean;
  /** Milliseconds left, never negative. */
  remainingMs(): number;
}

/** A deadline at an absolute time (epoch milliseconds). */
function deadlineAt(at: number, now: () => number): Deadline {
  return {
    expired: () => now() >= at,
    remainingMs: () => Math.max(0, at - now()),
  };
}

/**
 * A deadline `ms` milliseconds from now on the given clock. A non-finite or
 * negative `ms` fails closed: the deadline is already expired.
 */
export function deadlineIn(ms: number, now: () => number = Date.now): Deadline {
  return deadlineAt(now() + (Number.isFinite(ms) ? Math.max(0, ms) : 0), now);
}
