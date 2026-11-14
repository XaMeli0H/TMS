// Errors leave drivers only as TelematicsError. The message is the kind and
// nothing else: never a provider response body, a URL or a token. User-facing
// text is built from the code.

import type { TelematicsErrorCode } from "./types";

export type TelematicsErrorKind = "auth" | "licence" | "rate_limited" | "unavailable" | "bad_response";

export class TelematicsError extends Error {
  readonly kind: TelematicsErrorKind;
  /** Seconds the provider asked to wait (429 Retry-After), if it said. */
  readonly retryAfterSec: number | null;
  /** HTTP status of the failed response, if there was one. */
  readonly status: number | null;

  constructor(kind: TelematicsErrorKind, opts?: { retryAfterSec?: number; status?: number }) {
    super(kind);
    this.name = "TelematicsError";
    this.kind = kind;
    this.retryAfterSec = opts?.retryAfterSec ?? null;
    this.status = opts?.status ?? null;
  }
}

/** Code to store and show for any error out of a driver: its kind, else "internal". */
export function errorCodeOf(e: unknown): TelematicsErrorCode {
  return e instanceof TelematicsError ? e.kind : "internal";
}
