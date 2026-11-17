import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CenteredCard } from "@/components/shell/centered-card";
import { homePath } from "@/lib/auth/home";
import { captchaSiteKey } from "@/lib/captcha/check";
import { safeNextPath } from "@/lib/auth/safe-next";
import { getSessionContext, type SessionContext } from "@/lib/auth/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · TMS" };

const NOTICES: Record<string, string> = {
  link_invalid: "This link is invalid or has expired. Ask your admin for a new one.",
  link_failed: "This link could not be used. Ask your admin for a new one.",
  invitation_revoked: "This invitation is no longer valid. Ask for a new one.",
  reset_invalid: "This link is invalid or has expired. Ask for a new one with Forgot password.",
  reset_failed: "This link could not be used right now. Try again in a moment.",
};
const OUTAGE = "We could not check your session right now. You can still try to sign in.";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  // The form must stay reachable when Auth or the database is down (a stale
  // cookie would otherwise turn the sign-in page into an error page).
  let session: SessionContext | null = null;
  let outage = false;
  try {
    session = await getSessionContext();
  } catch (e) {
    console.error("[login] session check failed:", e instanceof Error ? e.message : e);
    outage = true;
  }
  if (session) redirect(homePath(session));

  // Sanitised here and again in signIn: the hidden field comes back from the browser.
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : undefined, "/");
  const notice = outage ? OUTAGE : typeof sp.error === "string" && Object.hasOwn(NOTICES, sp.error) ? NOTICES[sp.error] : undefined;

  return (
    <CenteredCard title="Sign in">
      <LoginForm next={next} notice={notice} captchaSiteKey={captchaSiteKey()} />
      {/* After the form, so the keyboard order stays email, password, Sign in. */}
      <p className="m-0 text-center">
        <Link href="/login/forgot" className="text-secondary text-muted underline underline-offset-2 hover:text-text">
          Forgot password?
        </Link>
      </p>
    </CenteredCard>
  );
}
