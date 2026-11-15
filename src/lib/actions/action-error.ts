// Error of a server action whose code reaches the client in production too.
//
// In a production build Next replaces the `message` of any error thrown from a
// server action, but forwards `digest` unchanged. ActionError therefore puts
// its code in `digest` as well; `errorCode()` reads it back on the client and
// `errorMessage()` (src/lib/errors/messages.ts) turns it into a sentence.
//
// Not "use server": this is a class, not an action.

/** Codes are snake_case identifiers: `forbidden`, `stale_record`. */
const CODE_RE = /^[a-z][a-z0-9_]*$/;

export class ActionError extends Error {
  readonly code: string;
  readonly digest: string;
  constructor(code: string) {
    super(code);
    this.name = "ActionError";
    this.code = code;
    this.digest = code;
  }
}

/**
 * The code of an error thrown by a server action, or "unknown".
 *
 * A code-shaped `digest` wins regardless of `message` (production erases the
 * message; Next's own digests are numeric hashes or upper-case like
 * `NEXT_REDIRECT;…`). Otherwise a code-shaped `message` (development), never
 * raw text such as a database error.
 */
export function errorCode(e: unknown): string {
  if (!(e instanceof Error)) return "unknown";
  const digest = (e as { digest?: unknown }).digest;
  if (typeof digest === "string" && CODE_RE.test(digest)) return digest;
  if (e instanceof ActionError && CODE_RE.test(e.code)) return e.code;
  return CODE_RE.test(e.message) ? e.message : "unknown";
}
