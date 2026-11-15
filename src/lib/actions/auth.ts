"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { ActionError } from "@/lib/actions/action-error";
import { COOKIE } from "@/lib/auth/cookies";
import { homePath } from "@/lib/auth/home";
import { hasFreshLinkSession } from "@/lib/auth/guards";
import { passwordProblem } from "@/lib/auth/password";
import { safeNextPath } from "@/lib/auth/safe-next";
import { getSessionContext } from "@/lib/auth/session";
import { bindInviteSession, finishInviteLink, inviteEnroll, inviteEnrollCheck, LINK_TOKEN_RE, prepareInviteLink } from "@/lib/platform/invites";
import { clearLoginFailures, clientIp, emailKey, releaseLoginAttempt, reserveLoginAttempt, type LoginKey } from "@/lib/platform/login-limit";
import { isAuthOutage } from "@/lib/supabase/auth-outage";
import { createClient } from "@/lib/supabase/server";
import { secondsUntilFinish } from "@/lib/team/link-timing";
import { parseThemeChoice } from "@/lib/theme/theme";

// Sign-in, sign-out, the invite/recovery link and the first password. These
// run without a guard (see ALLOW in src/lib/qa/action-guards.test.ts). Form
// state never carries a password back to the browser, and nothing here logs one.

type FormState = { error?: string } | undefined;

const BAD_CREDENTIALS = "Email or password is incorrect.";
const TOO_MANY = "Too many attempts. Try again in a few minutes.";
const AUTH_DOWN = "We could not sign you in right now. Try again in a moment.";
const YEAR = 60 * 60 * 24 * 365;
const WRONG_SESSION = "This page can't be used from this session. Open your link again, or ask your admin for a new one.";

function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

/** Removes Supabase's session cookies (`sb-<ref>-auth-token`, its chunks, the PKCE verifier) from the response. */
async function clearAuthCookies(): Promise<void> {
  const store = await cookies();
  for (const c of store.getAll()) {
    if (/^sb-.+-auth-token(?:-code-verifier)?(?:\.\d+)?$/.test(c.name)) store.delete(c.name);
  }
}

/** Ends the session in this browser only. Local cookies go even when Auth cannot be reached. */
async function endLocalSession(): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error && error.name !== "AuthSessionMissingError") console.error("[auth] sign-out:", error.status ?? "", error.message);
  await clearAuthCookies();
}

export async function signIn(_prev: FormState, form: FormData): Promise<{ error?: string }> {
  const email = field(form, "email").trim();
  const password = field(form, "password");
  const next = safeNextPath(field(form, "next"), "/");
  // One vague message for every credential failure: no hint whether the email exists.
  if (!email || !password) return { error: BAD_CREDENTIALS };

  // Reserve this attempt before Auth is asked (atomic per IP and pair, see login-limit.ts).
  const key: LoginKey = { emailHash: emailKey(email), ip: clientIp(await headers()) };
  let attemptId: string;
  try {
    const reservation = await reserveLoginAttempt(key);
    if (!reservation.ok) return { error: TOO_MANY };
    attemptId = reservation.id;
  } catch (e) {
    // Fail closed: without the limiter there is no brute-force protection.
    console.error("[auth]", e instanceof Error ? e.message : e);
    return { error: AUTH_DOWN };
  }

  const supabase = await createClient();
  let userId: string;
  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      if (error?.status === 429 || isAuthOutage(error)) {
        // Not a credential check: the attempt is given back.
        await releaseLoginAttempt(attemptId);
        if (error?.status === 429) return { error: TOO_MANY };
        console.error("[auth] sign-in unavailable:", error?.message);
        return { error: AUTH_DOWN };
      }
      // Wrong credentials: the reservation stays as the recorded failure.
      return { error: BAD_CREDENTIALS };
    }
    userId = data.user.id;
  } catch (e) {
    await releaseLoginAttempt(attemptId);
    throw e;
  }
  await clearLoginFailures(key);

  // The saved theme follows the user to this browser.
  const { data: profile } = await supabase.from("profiles").select("theme").eq("id", userId).maybeSingle();
  if (profile) {
    const store = await cookies();
    store.set(COOKIE.theme, parseThemeChoice(profile.theme), { path: "/", sameSite: "lax", maxAge: YEAR, secure: process.env.NODE_ENV === "production" });
  }
  // "/" sends the user on to homePath.
  redirect(next);
}

export async function signOut(): Promise<void> {
  await endLocalSession();
  (await cookies()).delete(COOKIE.activeOrg);
  redirect("/login");
}

/** The callback page again, for the same link: `extra` adds the step and wait. */
function callbackHref(token: string, extra: Record<string, string> = {}): string {
  return `/auth/callback?${new URLSearchParams({ token_hash: token, type: "invite", ...extra }).toString()}`;
}

/** The session id (`session_id` claim) of an access token the server just received from Auth. */
function sessionIdOf(accessToken: string): string | null {
  try {
    const claims = JSON.parse(Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString()) as { session_id?: unknown };
    return typeof claims.session_id === "string" ? claims.session_id : null;
  } catch {
    return null;
  }
}

/**
 * "Continue" on /auth/callback, step 1 (a POST, so link previews and mail
 * scanners that GET the URL do nothing). The account behind the link was
 * locked down when the link was issued; this step ends any session again and
 * starts the δ wait (src/lib/team/link-timing.ts) before step 2 may open it.
 */
export async function continueFromLink(form: FormData): Promise<void> {
  const token = field(form, "token_hash");
  if (!LINK_TOKEN_RE.test(token) || field(form, "type") !== "invite") redirect("/login?error=link_invalid");

  let result;
  try {
    result = await prepareInviteLink(token);
  } catch {
    redirect("/login?error=link_failed");
  }
  if (result.status === "too_young") redirect(callbackHref(token, { notice: "not_yet" }));
  if (result.status !== "ok" || !result.preparedAt) redirect("/login?error=link_invalid");
  redirect(callbackHref(token, { step: "finish", wait: String(secondsUntilFinish(new Date(result.preparedAt), new Date())) }));
}

/**
 * Step 2, submitted by the page once δ has passed (or by hand without
 * JavaScript): spends the link and opens the account, then signs this browser
 * in with an Auth token minted for it a moment ago and binds that session; only
 * it may set the first password. Any failure leaves an account nobody can
 * enter (random password, no session): a neutral error, and a new link is needed.
 */
export async function finishFromLink(form: FormData): Promise<void> {
  const token = field(form, "token_hash");
  if (!LINK_TOKEN_RE.test(token) || field(form, "type") !== "invite") redirect("/login?error=link_invalid");

  let result;
  try {
    result = await finishInviteLink(token);
  } catch {
    redirect("/login?error=link_failed");
  }
  if (result.status === "too_young") redirect(callbackHref(token, { step: "finish", wait: "5" }));
  if (result.status === "not_prepared") redirect(callbackHref(token));
  if (result.status === "failed") redirect("/login?error=link_failed");
  if (result.status !== "ok") redirect("/login?error=link_invalid");

  await endLocalSession();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ type: "magiclink", token_hash: result.authTokenHash });
  const sessionId = data.session ? sessionIdOf(data.session.access_token) : null;
  if (error || data.user?.id !== result.userId || !sessionId || !(await bindInviteSession(result.userId, sessionId))) {
    console.error("[auth] could not sign in after Continue:", error?.code ?? error?.status ?? "session not bound");
    await endLocalSession();
    redirect("/login?error=link_failed");
  }
  redirect("/auth/set-password");
}

/**
 * The first password (or a reset one), without the current password: allowed
 * only on a session that a link created minutes ago (isFreshLinkSession).
 */
export async function setInitialPassword(_prev: FormState, form: FormData): Promise<{ error?: string }> {
  if (!(await hasFreshLinkSession())) throw new ActionError("link_expired");
  const supabase = await createClient();

  const problem = passwordProblem(field(form, "password"), field(form, "confirm"));
  if (problem) return { error: problem };

  // An account our invite flow issued a link for may be enrolled only from the
  // session Continue created and bound; any other session is signed out.
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId = typeof claimsData?.claims?.sub === "string" ? claimsData.claims.sub : null;
  const sessionId = typeof claimsData?.claims?.session_id === "string" ? claimsData.claims.session_id : null;
  if (!userId || !sessionId) throw new ActionError("link_expired");
  const binding = await inviteEnrollCheck(userId, sessionId);
  if (binding === "wrong_session") {
    await endLocalSession();
    return { error: WRONG_SESSION };
  }

  const { error } = await supabase.auth.updateUser({ password: field(form, "password") });
  if (error) {
    console.error("[auth] set password failed:", error.code ?? error.status);
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.code === "same_password") return { error: "Choose a password you have not used before." };
    return { error: "We could not set your password. Try again." };
  }
  if (binding === "bound") {
    const done = await inviteEnroll(userId, sessionId);
    if (done !== "enrolled") console.error("[auth] enrolment after setting the password returned", done);
  }
  const session = await getSessionContext();
  redirect(session ? homePath(session) : "/login");
}
