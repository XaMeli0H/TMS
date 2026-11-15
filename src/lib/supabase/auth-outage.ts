import { isAuthRetryableFetchError, isAuthSessionMissingError } from "@supabase/supabase-js";

/**
 * The Auth server could not answer (network failure, timeout, 5xx), as opposed
 * to answering "no session" or "token rejected" (4xx). An outage must not look
 * like a sign-out: that would throw everyone onto the login form at once.
 * Shared by src/proxy.ts and getSessionContext so both judge the same way.
 */
export function isAuthOutage(error: unknown): boolean {
  if (!error) return false;
  if (isAuthRetryableFetchError(error)) return true; // fetch failed: status 0, or a retryable 5xx
  if (isAuthSessionMissingError(error)) return false;
  const status = (error as { status?: unknown }).status;
  return typeof status !== "number" || status === 0 || status >= 500;
}
