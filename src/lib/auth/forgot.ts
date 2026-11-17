// Self-service "Forgot password" (/login/forgot): the page's texts, the form's
// state, the limiter's numbers and who is served. Pure; the server side is
// src/lib/platform/password-reset.ts and requestPasswordReset in
// src/lib/actions/auth.ts.
//
// The answer to a request never depends on the account: every request with a
// well-formed address gets the same FORGOT_SENT object, before any lookup is
// made (the work runs after the response, see requestPasswordReset).

/** The one answer to every well-formed request, whatever happened behind it. */
export const FORGOT_SENT_TEXT = "If an account with that address exists, we sent a link to set a new password. It works once.";

/** Shown instead of the form when email is not set up (local development, the e2e suite): nothing can be sent. */
export const FORGOT_ADMIN_TEXT = "Access is reset by an administrator. Ask your company's administrator for a new sign-in link.";

/** `invalid`: the address (shown under the field); `refused`: the request itself (the security check, a refusal), shown above it. */
export type ForgotState = { status: "sent" } | { status: "unavailable" } | { status: "invalid"; error: string } | { status: "refused"; error: string } | undefined;

/** The same object for every branch: the browser can tell nothing from it. */
export const FORGOT_SENT: ForgotState = Object.freeze({ status: "sent" as const });
export const FORGOT_UNAVAILABLE: ForgotState = Object.freeze({ status: "unavailable" as const });

/**
 * Requests per hour: 3 per address (across IPs) and 10 per client IP (its /64
 * for IPv6, clientIp in login-limit.ts). Counted in their own table, apart from
 * sign-in attempts. Over either limit: the same answer, nothing sent.
 */
export const RESET_LIMIT = { windowMs: 60 * 60 * 1000, perEmail: 3, perIp: 10 } as const;

export function resetWindowStart(now: Date, windowMs: number = RESET_LIMIT.windowMs): Date {
  return new Date(now.getTime() - windowMs);
}

/** What the database says about the typed address (invite_account_state), and the account's live rooms. */
export type ResetFacts = {
  /** The Auth user the lookup found, or null. */
  userId: string | null;
  /** That user's current Auth email, lower case. */
  authEmail: string | null;
  claim: { organizationId: string; userId: string | null } | null;
  /** No bound claim, or the claim is enrolled. */
  enrolled: boolean;
  emailMismatch: boolean;
  isPlatformAdmin: boolean;
  /** Rooms, not archived, where the account's membership is active. */
  liveRooms: string[];
};

/** Why nothing is sent; written to the server log as a code, never shown. */
export type ResetSkip = "no_account" | "platform_admin" | "mismatch" | "no_room" | "pending_elsewhere";

export type ResetDecision =
  | { kind: "skip"; reason: ResetSkip }
  /** An established account: a self-service link that changes nothing until Continue (migration 0021). */
  | { kind: "reset"; userId: string; email: string }
  /** Still waiting on its first invite in a live room it is active in: that room's invite link again. */
  | { kind: "reinvite"; userId: string; email: string; room: string };

/**
 * Who is served. `typedEmail` is already normalised (trimmed, lower case). The
 * lookup may find an account by a claim whose email Auth no longer has: such
 * an account is never written to at the typed address.
 */
export function resetDecision(typedEmail: string, f: ResetFacts): ResetDecision {
  if (!f.userId || !f.authEmail || f.authEmail !== typedEmail) return { kind: "skip", reason: "no_account" };
  if (f.isPlatformAdmin) return { kind: "skip", reason: "platform_admin" };
  if (f.emailMismatch) return { kind: "skip", reason: "mismatch" };
  if (f.liveRooms.length === 0) return { kind: "skip", reason: "no_room" };
  if (f.claim && !f.enrolled) {
    // A room's own unfinished invite: re-sent by that room's rules (the database checks them again).
    if (f.claim.userId === f.userId && f.liveRooms.includes(f.claim.organizationId)) {
      return { kind: "reinvite", userId: f.userId, email: f.authEmail, room: f.claim.organizationId };
    }
    return { kind: "skip", reason: "pending_elsewhere" };
  }
  return { kind: "reset", userId: f.userId, email: f.authEmail };
}
