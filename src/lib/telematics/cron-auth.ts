// The cron route's shared-secret check. Kept out of route.ts: a route file may
// export only its HTTP methods and segment config.

import { createHash, timingSafeEqual } from "node:crypto";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

/**
 * True when `header` is exactly `Bearer <secret>`. Both sides are hashed first,
 * so the comparison takes the same time whatever the lengths, and compared
 * with crypto.timingSafeEqual. An unset, empty or blank secret matches nothing.
 */
export function cronSecretMatches(header: string | null, secret: string | undefined): boolean {
  if (typeof secret !== "string" || secret.trim() === "") return false;
  if (typeof header !== "string") return false;
  return timingSafeEqual(sha256(header), sha256(`Bearer ${secret}`));
}
