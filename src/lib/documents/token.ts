// The driver upload link's token (Phase 4): 32 random bytes in base64url,
// shown once in the link /u/<token> and stored nowhere; the database keeps its
// SHA-256 in lowercase hex (load_upload_links.token_hash). Never log or audit
// a token. No I/O; server code only (node:crypto).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const TOKEN_BYTES = 32;

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

/** A new token; `random` is for tests. */
export function generateUploadToken(random: (n: number) => Buffer = randomBytes): string {
  return random(TOKEN_BYTES).toString("base64url");
}

/** The shape generateUploadToken produces: 43 base64url characters. Checked before any hashing or lookup. */
export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && TOKEN_RE.test(token);
}

/** The stored form: lowercase hex SHA-256 of the token's text. */
export function hashUploadToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isWellFormedTokenHash(hash: unknown): hash is string {
  return typeof hash === "string" && HASH_RE.test(hash);
}

/** Compares two hashes in constant time; false for empty or unequal lengths (without throwing). */
export function hashesEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  if (x.length === 0 || x.length !== y.length) {
    // Spend the same work as a real comparison, then refuse.
    timingSafeEqual(x, x);
    return false;
  }
  return timingSafeEqual(x, y);
}
