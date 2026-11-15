import "server-only";
import { createHash } from "node:crypto";
import { windowStart } from "@/lib/platform/login-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { DRIVER_LIMIT } from "./driver-rules";

// The driver upload link's limiter (Phase 4, task 5): the sign-in limiter's
// mechanism (migration 0001b, src/lib/platform/login-limit.ts) on its own
// table, upload_link_attempts (migration 0008b), reachable with the service
// key only. Every request of /u/<token> and /api/u/<token>/… is counted per
// link and per IP before the token is looked up; nothing is given back.
// Allowed to import createAdminClient by AGENTS.md (src/lib/documents/).

/**
 * The limiter's key for the link a request names: SHA-256 of a fixed prefix
 * and the token's text as given (at most 256 characters are hashed, the rest
 * of an absurd path segment is ignored). Not the token, and not the
 * token_hash the links table keeps: the limiter's rows cannot find a link.
 */
export function linkLimitKey(token: string): string {
  return createHash("sha256").update(`upload-link-limit:${token.slice(0, 256)}`, "utf8").digest("hex");
}

/** Counts this request, or says which limit refuses it. A database failure throws: the caller fails closed. */
export async function reserveUploadAttempt(token: string, ip: string, now = new Date()): Promise<{ ok: true } | { ok: false; limit: "link" | "ip" }> {
  const { data, error } = await createAdminClient()
    .rpc("upload_link_attempt_reserve", {
      p_link_key: linkLimitKey(token),
      p_ip: ip,
      p_since: windowStart(now, DRIVER_LIMIT.windowMs).toISOString(),
      p_link_limit: DRIVER_LIMIT.perLink,
      p_ip_limit: DRIVER_LIMIT.perIp,
    })
    .single<{ refused: "link" | "ip" | null }>();
  if (error || !data) throw new Error(`upload limiter unavailable: ${error?.message ?? "no row"}`);
  return data.refused ? { ok: false, limit: data.refused } : { ok: true };
}
