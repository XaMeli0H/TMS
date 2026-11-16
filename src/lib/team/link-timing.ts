// Timing rules of our own one-time links (Task 7, fix round 3, D2/D3). Pure.
//
// Auth accepts a request and may finish it up to its request time limit later
// (10 s on this Auth version: GOTRUE_API_MAX_REQUEST_DURATION default). So the
// account is cleaned in steps further apart than that: Continue first
// "prepares" (no earlier than δ after the link was issued), then "finishes" (no
// earlier than δ after preparing). Nothing accepted before a step can still be
// in flight when the next one runs. The database functions of migration 0001c
// enforce the same rules under a row lock; these helpers drive the page's
// countdown and are unit-tested.

/** δ: twice Auth's request time limit (10 s). Auth's limit must stay at or below δ / 2. */
export const LINK_DELTA_S = 20;
/** A link works for 7 days from issue. */
export const LINK_MAX_AGE_S = 7 * 24 * 60 * 60;
/**
 * A self-service "Forgot password" link (src/lib/platform/password-reset.ts)
 * must be opened with Continue within 1 hour of the request. Continue then
 * locks the account and turns it into an ordinary link of the rules above
 * (migration 0021, password_reset_begin), timed from that moment.
 */
export const SELF_RESET_MAX_AGE_S = 60 * 60;

const age = (from: Date, now: Date) => (now.getTime() - from.getTime()) / 1000;

/** Step 1 (prepare): the link must be at least δ and at most 7 days old. */
export function prepareVerdict(issuedAt: Date, now: Date): "ok" | "too_young" | "expired" {
  const a = age(issuedAt, now);
  if (a > LINK_MAX_AGE_S) return "expired";
  return a < LINK_DELTA_S ? "too_young" : "ok";
}

/** Step 2 (finish): step 1 must have run at least δ ago, and the link must still be within 7 days. */
export function finishVerdict(issuedAt: Date, preparedAt: Date | null, now: Date): "ok" | "not_prepared" | "too_young" | "expired" {
  if (age(issuedAt, now) > LINK_MAX_AGE_S) return "expired";
  if (!preparedAt) return "not_prepared";
  return age(preparedAt, now) < LINK_DELTA_S ? "too_young" : "ok";
}

/** Whole seconds the page waits before submitting step 2 by itself. */
export function secondsUntilFinish(preparedAt: Date, now: Date): number {
  return Math.max(0, Math.ceil(LINK_DELTA_S - age(preparedAt, now)));
}

/** Whole seconds until step 1 may run: δ after the link was issued. */
export function secondsUntilPrepare(issuedAt: Date, now: Date): number {
  return Math.max(0, Math.ceil(LINK_DELTA_S - age(issuedAt, now)));
}

/**
 * The countdown of the "Preparing your account" page for `step` (ACC-8): the
 * real time left from the link's times in the database (`times`, read without
 * changing anything) when they are known, else `fallback` (the URL's `wait`).
 * A reload therefore continues the countdown instead of starting it again.
 * The steps' own checks (prepareVerdict, finishVerdict, in the database) are
 * unchanged: an early press is still refused and comes back here.
 */
export function pageWaitSeconds(step: "prepare" | "finish", times: { issuedAt: string; preparedAt: string | null } | null, now: Date, fallback: number): number {
  if (!times) return fallback;
  const at = step === "finish" ? times.preparedAt : times.issuedAt;
  if (at === null) return fallback;
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return fallback;
  return Math.min(LINK_DELTA_S, step === "finish" ? secondsUntilFinish(d, now) : secondsUntilPrepare(d, now));
}
