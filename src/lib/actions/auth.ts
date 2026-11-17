"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { ActionError } from "@/lib/actions/action-error";
import { assertCaptcha } from "@/lib/captcha/check";
import { COOKIE } from "@/lib/auth/cookies";
import { homePath } from "@/lib/auth/home";
import { FORGOT_SENT, FORGOT_UNAVAILABLE, type ForgotState } from "@/lib/auth/forgot";
import { hasFreshLinkSession, requireSession } from "@/lib/auth/guards";
import { changePasswordProblems, passwordProblem, SAME_PASSWORD, WRONG_CURRENT, type PasswordFields } from "@/lib/auth/password";
import { safeNextPath } from "@/lib/auth/safe-next";
import { isUsTimezone } from "@/lib/format/datetime";
import { getSessionContext } from "@/lib/auth/session";
import { bindInviteSession, finishInviteLink, inviteEnroll, inviteEnrollCheck, LINK_TOKEN_RE, prepareInviteLink } from "@/lib/platform/invites";
import { clearLoginFailures, clientIp, emailKey, releaseLoginAttempt, reserveLoginAttempt, type LoginKey } from "@/lib/platform/login-limit";
import { beginSelfReset, handlePasswordResetRequest } from "@/lib/platform/password-reset";
import { invitationForLink, inviteLinkGrantHolds } from "@/lib/platform/room-invitations";
import { emailConfigured } from "@/lib/email/send";
import { errorMessage } from "@/lib/errors/messages";
import { isValidEmail, normalizeEmail } from "@/lib/team/invite";
import { isAuthOutage } from "@/lib/supabase/auth-outage";
import { createDetachedClient } from "@/lib/supabase/detached";
import { createClient } from "@/lib/supabase/server";
import { LINK_DELTA_S, secondsUntilFinish } from "@/lib/team/link-timing";
import { parseThemeChoice } from "@/lib/theme/theme";

// Sign-in, sign-out, "Forgot password", the invite/recovery link (and the
// routing of a room invitation's link to its own page) and the first
// password. These run without a guard (see ALLOW in src/lib/qa/action-guards.test.ts);
// changePassword, a personal setting, runs under requireSession. Form
// state never carries a password back to the browser, and nothing here logs one.

type FormState = { error?: string } | undefined;

/** The first-password form's answer: a sentence for the form, or the time zone field's own error. Never carries a password back. */
export type SetPasswordState = { error?: string; fieldErrors?: { timezone?: string } } | undefined;

const BAD_CREDENTIALS = "Email or password is incorrect.";
const TOO_MANY = "Too many attempts. Try again in a few minutes.";
const AUTH_DOWN = "We could not sign you in right now. Try again in a moment.";
const YEAR = 60 * 60 * 24 * 365;
const BAD_ZONE = "Choose a time zone from the list.";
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
  // Turnstile first, before the limiter or Auth sees anything (off unless both keys are set; src/lib/captcha).
  await assertCaptcha(form, await headers());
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

/**
 * "Forgot password" (/login/forgot). Public: there is no session to guard (see
 * ALLOW in src/lib/qa/action-guards.test.ts). Every well-formed request gets
 * the very same answer (FORGOT_SENT) before anything is looked up: the
 * limiter, the account lookup, issuing and sending all run in after(), once
 * the response has gone out, so neither the answer nor its timing tells
 * whether the address has an account, is limited, or whether sending failed.
 * Only the address's form is checked first (that says nothing about accounts).
 * Email not set up: nothing is sent, and the page says to ask an administrator.
 * Nothing on the account changes here (src/lib/platform/password-reset.ts).
 */
export async function requestPasswordReset(_prev: ForgotState, form: FormData): Promise<ForgotState> {
  if (!emailConfigured()) return FORGOT_UNAVAILABLE;
  // Turnstile before the address is even read (off unless both keys are set; src/lib/captcha).
  await assertCaptcha(form, await headers());
  const email = normalizeEmail(field(form, "email"));
  if (!isValidEmail(email)) return { status: "invalid", error: errorMessage("invalid_email") };
  const ip = clientIp(await headers());
  after(async () => {
    try {
      // A code only: never the address, a link or a hash.
      console.info("[auth] password reset request:", await handlePasswordResetRequest({ email, ip }));
    } catch (e) {
      console.error("[auth] password reset request failed:", e instanceof Error ? e.name : "unknown");
    }
  });
  return FORGOT_SENT;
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
  const type = field(form, "type");
  if (!LINK_TOKEN_RE.test(token) || (type !== "invite" && type !== "reset")) redirect("/login?error=link_invalid");

  // A room invitation's link (migration 0026): its own page, which asks for the invited account's session.
  // Decided only here, after Continue, so the GET of every type=invite link looks the same.
  if (type === "invite") {
    let isInvitation = false;
    try {
      isInvitation = (await invitationForLink(token)) !== null;
    } catch {
      redirect("/login?error=link_failed");
    }
    if (isInvitation) redirect(`/auth/callback?${new URLSearchParams({ token_hash: token, type: "invite", step: "invitation" }).toString()}`);
    // A new account's link whose grant no longer holds (whoever gave it lost the right): refused before
    // anything is opened or the password is asked for. The account stays as it was; a new link is needed.
    let holds = true;
    try {
      holds = await inviteLinkGrantHolds(token);
    } catch {
      redirect("/login?error=link_failed");
    }
    if (!holds) redirect("/login?error=invitation_revoked");
  }

  if (type === "reset") {
    // A self-service link (/login/forgot): Continue is the moment the account is
    // locked down and the token becomes an ordinary link issued now, so step 1
    // waits δ from here. A link already begun (the page was reloaded, or the
    // countdown did not run) is an ordinary link: it falls through to step 1.
    let begun: Awaited<ReturnType<typeof beginSelfReset>>;
    try {
      begun = await beginSelfReset(token);
    } catch (e) {
      console.error("[auth] self-service reset could not begin:", e instanceof Error ? e.name : "unknown");
      redirect("/login?error=reset_failed");
    }
    if (begun === "ok") redirect(callbackHref(token, { step: "prepare", wait: String(LINK_DELTA_S) }));
    if (begun === "expired") redirect("/login?error=reset_invalid");
  }

  let result;
  try {
    result = await prepareInviteLink(token);
  } catch {
    redirect("/login?error=link_failed");
  }
  if (result.status === "too_young") redirect(callbackHref(token, { notice: "not_yet" }));
  if (result.status !== "ok" || !result.preparedAt) redirect(type === "reset" ? "/login?error=reset_invalid" : "/login?error=link_invalid");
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
export async function setInitialPassword(_prev: SetPasswordState, form: FormData): Promise<SetPasswordState> {
  if (!(await hasFreshLinkSession())) throw new ActionError("link_expired");
  const supabase = await createClient();

  const problem = passwordProblem(field(form, "password"), field(form, "confirm"));
  if (problem) return { error: problem };
  // The person's time zone, chosen on the same form: one of the allowed zones,
  // refused before anything is written. A form without the field (an older
  // page) leaves the profile following the room.
  const zone = form.get("timezone");
  if (zone !== null && !isUsTimezone(zone)) return { fieldErrors: { timezone: BAD_ZONE } };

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
  // Only now, with the password set: the zone is the person's own profile
  // column (a personal setting, like the name and theme; not audited). A
  // failed write does not undo the password: the person follows the room's
  // zone and can choose one in Settings › Profile or the header.
  if (typeof zone === "string") {
    const { data, error: zoneError } = await supabase.from("profiles").update({ timezone: zone }).eq("id", userId).select("id");
    if (zoneError || !data || data.length !== 1) console.error("[auth] time zone save after setting the password failed:", zoneError?.message ?? "no row updated");
  }
  const session = await getSessionContext();
  redirect(session ? homePath(session) : "/login");
}

/** The change-password form's answer. Never carries a password back. */
export type ChangePasswordState = { error?: string; fieldErrors?: PasswordFields; changed?: boolean } | undefined;

const REAUTH = "Sign out, sign in again, then change the password.";
const CHANGE_FAILED = "We could not change your password. Try again.";
const CHECK_DOWN = "We could not check your password right now. Try again in a moment.";

/**
 * Asks Auth whether `password` is the account's password, through a detached
 * client (no cookies), so the caller's own session stays as it is. The session
 * this check creates is signed out at once.
 */
async function checkPassword(email: string, password: string, userId: string): Promise<"ok" | "wrong" | "throttled" | "unavailable"> {
  const probe = createDetachedClient();
  const { data, error } = await probe.auth.signInWithPassword({ email, password });
  if (data.session) {
    const { error: outError } = await probe.auth.signOut({ scope: "local" });
    if (outError) console.error("[auth] could not end the password-check session:", outError.status ?? "", outError.code ?? "");
  }
  if (error || !data.user) {
    if (error?.status === 429) return "throttled";
    if (isAuthOutage(error)) {
      console.error("[auth] password check unavailable:", error?.status ?? "", error?.code ?? "");
      return "unavailable";
    }
    return "wrong";
  }
  // The email came from this session, so this is the same account; anything else is not trusted.
  if (data.user.id !== userId) {
    console.error("[auth] password check answered for another account");
    return "unavailable";
  }
  return "ok";
}

/**
 * Settings › Profile: the signed-in user's own password, after the current one
 * is checked on the server. A personal setting (AGENTS.md): requireSession, no
 * audit row. Wrong current passwords count in the sign-in limiter under the
 * same key as the sign-in form (the account's email and the visitor's IP), so
 * this form guesses no faster than that one. Other sessions of the user end;
 * this one stays.
 */
export async function changePassword(_prev: ChangePasswordState, form: FormData): Promise<ChangePasswordState> {
  const s = await requireSession();
  const current = field(form, "current_password");
  const password = field(form, "password");
  const problems = changePasswordProblems(current, password, field(form, "confirm"));
  if (problems) return { fieldErrors: problems };
  if (!s.email) return { error: CHANGE_FAILED };

  // The same reservation as signIn: a wrong current password stays as a recorded failure.
  const key: LoginKey = { emailHash: emailKey(s.email), ip: clientIp(await headers()) };
  let attemptId: string;
  try {
    const reservation = await reserveLoginAttempt(key);
    if (!reservation.ok) return { error: TOO_MANY };
    attemptId = reservation.id;
  } catch (e) {
    // Fail closed, as signIn does.
    console.error("[auth]", e instanceof Error ? e.message : e);
    return { error: CHECK_DOWN };
  }

  let verdict: Awaited<ReturnType<typeof checkPassword>>;
  try {
    verdict = await checkPassword(s.email, current, s.userId);
  } catch (e) {
    await releaseLoginAttempt(attemptId);
    throw e;
  }
  if (verdict === "wrong") return { fieldErrors: { current: WRONG_CURRENT } };
  if (verdict !== "ok") {
    // Not a credential check: the attempt is given back.
    await releaseLoginAttempt(attemptId);
    return { error: verdict === "throttled" ? TOO_MANY : CHECK_DOWN };
  }
  await clearLoginFailures(key);

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    console.error("[auth] change password failed:", error.code ?? error.status);
    // "Secure password change": a session older than 24 hours needs a reauthentication nonce, and there is no email to send one.
    if (error.code === "reauthentication_needed" || error.code === "reauthentication_not_valid" || error.code === "reauth_nonce_missing") return { error: REAUTH };
    if (error.code === "weak_password") return { fieldErrors: { password: "Choose a stronger password." } };
    if (error.code === "same_password") return { fieldErrors: { password: SAME_PASSWORD } };
    return { error: CHANGE_FAILED };
  }
  // Every other browser signed in as this user is signed out; this one stays.
  const { error: othersError } = await supabase.auth.signOut({ scope: "others" });
  if (othersError) console.error("[auth] could not end the other sessions:", othersError.status ?? "", othersError.code ?? "");
  return { changed: true };
}
