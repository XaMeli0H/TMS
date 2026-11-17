// Our one-time link tokens, shared by the invite flow (invite-core.ts), room
// invitations (invitation-core.ts) and self-service resets (password-reset.ts).
// Not server-only: scripts/qa-invites.ts runs the flows with these. A token is
// never stored, logged or audited; only its sha256 reaches the database.
import { createHash, randomBytes } from "node:crypto";
import { ActionError } from "@/lib/actions/action-error";

/** Our link token: base64url of 32 random bytes. */
export const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** sha256 (hex) of a presented token: the only form in which a token reaches the database. */
export function linkHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * A new link token, its hash and its URL. `type` "invite": an ordinary link
 * (claims, 0001c, and room invitations, 0026: one shape for both, so a link
 * shown to an inviter never tells which it is); "reset": a self-service link
 * waiting for Continue (0021).
 */
export function newLink(type: "invite" | "reset" = "invite"): { token: string; hash: string; url: string } {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  if (!site) {
    console.error("[invites] config: NEXT_PUBLIC_SITE_URL is not set");
    throw new ActionError("invite_failed");
  }
  const token = randomBytes(32).toString("base64url");
  return { token, hash: linkHash(token), url: `${site}/auth/callback?${new URLSearchParams({ token_hash: token, type }).toString()}` };
}
