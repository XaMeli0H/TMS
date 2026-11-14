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
import { clearLoginFailures, clientIp, emailKey, releaseLoginAttempt, reserveLoginAttempt, type LoginKey } from "@/lib/platform/login-limit";
import { isAuthOutage } from "@/lib/supabase/auth-outage";
import { createClient } from "@/lib/supabase/server";
import { parseThemeChoice } from "@/lib/theme/theme";

// Sign-in, sign-out, the invite/recovery link and the first password. These
// run without a guard (see ALLOW in src/lib/qa/action-guards.test.ts). Form
// state never carries a password back to the browser, and nothing here logs one.

type FormState = { error?: string } | undefined;

const BAD_CREDENTIALS = "Email or password is incorrect.";
const TOO_MANY = "Too many attempts. Try again in a few minutes.";
const AUTH_DOWN = "We could not sign you in right now. Try again in a moment.";
const YEAR = 60 * 60 * 24 * 365;
const TOKEN_HASH_RE = /^[0-9a-f]{20,128}$/i;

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

/**
 * "Continue" on /auth/callback: verifies the one-time invite or recovery token.
 * A POST, so link previews and mail scanners that GET the URL do not use it up.
 * Any session already in this browser is ended first.
 */
export async function continueFromLink(form: FormData): Promise<void> {
  const tokenHash = field(form, "token_hash");
  const type = field(form, "type");
  if (!TOKEN_HASH_RE.test(tokenHash) || (type !== "invite" && type !== "recovery")) redirect("/login?error=link_invalid");

  await endLocalSession();
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  if (error) {
    console.error("[auth] link verification failed:", error.code ?? error.status ?? "unknown");
    redirect("/login?error=link_invalid");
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

  const { error } = await supabase.auth.updateUser({ password: field(form, "password") });
  if (error) {
    console.error("[auth] set password failed:", error.code ?? error.status);
    if (error.code === "weak_password") return { error: "Choose a stronger password." };
    if (error.code === "same_password") return { error: "Choose a password you have not used before." };
    return { error: "We could not set your password. Try again." };
  }
  const session = await getSessionContext();
  redirect(session ? homePath(session) : "/login");
}
