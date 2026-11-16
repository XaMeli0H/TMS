import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CenteredCard } from "@/components/shell/centered-card";
import { SubmitButton } from "@/components/ui/submit-button";
import { continueFromLink, finishFromLink } from "@/lib/actions/auth";
import { LINK_DELTA_S } from "@/lib/team/link-timing";
import { FinishCountdown } from "./finish-countdown";

export const metadata: Metadata = {
  title: "Continue · TMS",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Our own link token (src/lib/platform/invite-core.ts): base64url of 32 random bytes. */
const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * One-time links: /auth/callback?token_hash=<our token>&type=invite, and the
 * self-service "Forgot password" links with type=reset. Continue on a reset
 * link locks the account down and turns it into an ordinary link issued then
 * (continueFromLink); the page then counts down δ before step 1 ("prepare")
 * and δ again before step 2, as for any link.
 *
 * A GET changes nothing: link previews and mail scanners fetch the URL. The
 * person presses Continue (step 1, continueFromLink); the page then shows
 * "Preparing your account" and submits step 2 (finishFromLink) by itself once
 * the server's wait has passed, or asks for a second press without JavaScript.
 * The token appears only in the URL and the forms' hidden field; next.config.ts
 * sends Referrer-Policy: no-referrer and X-Robots-Tag: noindex for this path.
 */
export default async function CallbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = typeof sp.token_hash === "string" ? sp.token_hash : "";
  const type = sp.type === "reset" ? "reset" : sp.type === "invite" ? "invite" : null;
  if (!type || !LINK_TOKEN_RE.test(token)) redirect("/login?error=link_invalid");

  const hidden = (
    <>
      <input type="hidden" name="token_hash" value={token} />
      <input type="hidden" name="type" value={type} />
    </>
  );
  const raw = Number(typeof sp.wait === "string" ? sp.wait : "");
  const wait = Number.isInteger(raw) && raw >= 0 && raw <= LINK_DELTA_S ? raw : LINK_DELTA_S;

  // A reset link that Continue has just begun: an ordinary link now, step 1 after δ.
  if (type === "invite" && sp.step === "prepare") {
    return (
      <CenteredCard title="Preparing your account">
        <form action={continueFromLink} className="flex flex-col gap-3 [&>button]:w-full">
          {hidden}
          <FinishCountdown seconds={wait} />
        </form>
      </CenteredCard>
    );
  }

  if (type === "invite" && sp.step === "finish") {
    return (
      <CenteredCard title="Preparing your account">
        <form action={finishFromLink} className="flex flex-col gap-3 [&>button]:w-full">
          {hidden}
          <FinishCountdown seconds={wait} />
        </form>
      </CenteredCard>
    );
  }

  return (
    <CenteredCard title={type === "reset" ? "Set a new password" : "Set your password"}>
      {sp.notice === "not_yet" ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          This link is not active yet. Try again in a few seconds.
        </p>
      ) : null}
      <p className="m-0 text-text2">
        {type === "reset" ? "Continue to set a new password for TMS. Your current password stops working when you continue." : "Continue to set your password for TMS."}
      </p>
      <form action={continueFromLink} className="flex flex-col [&>button]:w-full">
        {hidden}
        <SubmitButton>Continue</SubmitButton>
      </form>
    </CenteredCard>
  );
}
