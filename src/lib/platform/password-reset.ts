import "server-only";
import { RESET_LIMIT, resetDecision, resetWindowStart, type ResetFacts, type ResetSkip } from "@/lib/auth/forgot";
import { emailLink } from "@/lib/email/link-email";
import { createAdminClient } from "@/lib/supabase/admin";
import { normalizeEmail } from "@/lib/team/invite";
import { SELF_RESET_MAX_AGE_S } from "@/lib/team/link-timing";
import { LINK_TOKEN_RE, linkHash, newLink, relink } from "./invite-core";
import { emailKey } from "./login-limit";

// Self-service "Forgot password", server side (migration 0021). Called by
// requestPasswordReset (src/lib/actions/auth.ts) AFTER its response is sent,
// and by continueFromLink for a link of type "reset".
//
// A request never changes the account it names: for an established account it
// stores only the hash of a new link on its own request row and emails the
// link. The account is locked down (as an admin's "Reset access" does at once)
// only when the holder of that link presses Continue (password_reset_begin),
// so a stranger who knows an address can neither lock its owner out nor end
// their sessions. An account still waiting on its first invite gets that
// room's invite link again through the invite flow (its account is already
// locked until the link is used, so nothing new is taken from it).
//
// Logged: an outcome code only. Never the address, a link, a token or a hash.

/** What happened to one request; the server log's code. */
export type ResetRequestCode = "limited_email" | "limited_ip" | ResetSkip | "sent_reset" | "sent_invite" | "send_failed" | "issue_failed";

type StateRow = {
  user_id: string | null;
  auth_email: string | null;
  claim_organization_id: string | null;
  claim_user_id: string | null;
  claim_id: string | null;
  enrolled: boolean;
  email_mismatch: boolean;
  is_platform_admin: boolean;
};

/** The limiter's step: reserves this request's row, or names the limit that refuses it. Throws when the database fails (the caller sends nothing). */
async function reserve(emailHash: string, ip: string, now: Date): Promise<{ ok: true; id: string } | { ok: false; limit: "email" | "ip" }> {
  const { data, error } = await createAdminClient()
    .rpc("password_reset_reserve", {
      p_email_hash: emailHash,
      p_ip: ip,
      p_since: resetWindowStart(now).toISOString(),
      p_email_limit: RESET_LIMIT.perEmail,
      p_ip_limit: RESET_LIMIT.perIp,
    })
    .single<{ request_id: string | null; refused: "email" | "ip" | null }>();
  if (error || !data) throw new Error(`reset limiter unavailable: ${error?.code ?? "no row"}`);
  if (data.refused) return { ok: false, limit: data.refused };
  if (!data.request_id) throw new Error("reset limiter returned neither an id nor a refusal");
  return { ok: true, id: data.request_id };
}

async function facts(email: string): Promise<ResetFacts> {
  const svc = createAdminClient();
  const { data, error } = await svc.rpc("invite_account_state", { p_email: email, p_user_id: null });
  if (error) throw new Error(`account state: ${error.code ?? "failed"}`);
  const r = ((data ?? []) as StateRow[])[0];
  const base = {
    userId: r?.user_id ?? null,
    authEmail: r?.auth_email ?? null,
    claim: r?.claim_id ? { organizationId: r.claim_organization_id!, userId: r.claim_user_id } : null,
    enrolled: r?.enrolled ?? false,
    emailMismatch: r?.email_mismatch ?? false,
    isPlatformAdmin: r?.is_platform_admin ?? false,
  };
  if (!base.userId) return { ...base, liveRooms: [] };

  const members = await svc.from("organization_members").select("organization_id").eq("user_id", base.userId).eq("is_active", true).order("organization_id");
  if (members.error) throw new Error(`memberships: ${members.error.code ?? "failed"}`);
  const ids = ((members.data ?? []) as { organization_id: string }[]).map((m) => m.organization_id);
  if (ids.length === 0) return { ...base, liveRooms: [] };
  const rooms = await svc.from("organizations").select("id").in("id", ids).is("archived_at", null).order("id");
  if (rooms.error) throw new Error(`rooms: ${rooms.error.code ?? "failed"}`);
  return { ...base, liveRooms: ((rooms.data ?? []) as { id: string }[]).map((o) => o.id) };
}

async function roomName(room: string): Promise<string> {
  const { data, error } = await createAdminClient().from("organizations").select("name").eq("id", room).maybeSingle();
  if (error) throw new Error(`room name: ${error.code ?? "failed"}`);
  return (data as { name: string } | null)?.name ?? "";
}

/**
 * Handles one request whose answer has already gone out. Never throws for an
 * expected outcome; a database failure throws (the caller logs its name).
 */
export async function handlePasswordResetRequest(input: { email: string; ip: string }, now = new Date()): Promise<ResetRequestCode> {
  const email = normalizeEmail(input.email);
  const reservation = await reserve(emailKey(email), input.ip, now);
  if (!reservation.ok) return reservation.limit === "email" ? "limited_email" : "limited_ip";

  const decision = resetDecision(email, await facts(email));
  if (decision.kind === "skip") return decision.reason;

  if (decision.kind === "reinvite") {
    let link: string;
    try {
      link = (await relink(createAdminClient(), { organizationId: decision.room, userId: decision.userId, actor: { kind: "room_admin", userId: null } })).inviteLink;
    } catch {
      // The room's rules refused under the database's locks (it changed meanwhile): nothing was issued.
      return "issue_failed";
    }
    const mail = await emailLink({ kind: "invite", to: decision.email, inviterName: "", roomName: await roomName(decision.room), link });
    return mail.emailSent ? "sent_invite" : "send_failed";
  }

  const link = newLink("reset");
  const { data, error } = await createAdminClient()
    .from("password_reset_requests")
    .update({ user_id: decision.userId, link_hash: link.hash, link_issued_at: now.toISOString() })
    .eq("id", reservation.id)
    .select("id");
  if (error || !data || data.length !== 1) return "issue_failed";
  const mail = await emailLink({ kind: "self_reset", to: decision.email, link: link.url });
  return mail.emailSent ? "sent_reset" : "send_failed";
}

/**
 * Continue on a self-service link: "ok" when the account is now locked down
 * and the same token has become an ordinary one-time link (invite_prepare and
 * invite_finish take it from here, δ apart); "invalid" or "expired" otherwise,
 * with nothing changed.
 */
export async function beginSelfReset(token: string): Promise<"ok" | "invalid" | "expired"> {
  if (!LINK_TOKEN_RE.test(token)) return "invalid";
  const { data, error } = await createAdminClient().rpc("password_reset_begin", { p_link_hash: linkHash(token), p_max_age_s: SELF_RESET_MAX_AGE_S });
  if (error) throw new Error(`reset begin: ${error.code ?? "failed"}`);
  return data === "ok" || data === "expired" ? data : "invalid";
}
