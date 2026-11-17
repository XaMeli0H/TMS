import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CenteredCard } from "@/components/shell/centered-card";
import { SubmitButton } from "@/components/ui/submit-button";
import { continueFromLink, finishFromLink, signOut } from "@/lib/actions/auth";
import { declineRoomInvitation, joinRoomInvitation } from "@/lib/actions/invitations";
import { getSessionContext } from "@/lib/auth/session";
import { inviteLinkTimes } from "@/lib/platform/invites";
import { invitationForLink, type InvitationByLink } from "@/lib/platform/room-invitations";
import { FALLBACK_INVITER } from "@/lib/email/link-messages";
import { JOIN_TEXT, LINK_PAGE } from "@/lib/team/invitation-policy";
import { LINK_DELTA_S, pageWaitSeconds } from "@/lib/team/link-timing";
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
 *
 * A room invitation's link (migration 0026: an account that already exists,
 * invited to another room) has the same shape, and the GET of every
 * type=invite link is the same neutral page, whatever is behind the token: a
 * new account's link, an invitation's, or one that opens nothing (a link the
 * server held back, a spent or a mistyped one). Only Continue (a POST,
 * continueFromLink) tells them apart: a new account counts down to its
 * password; an invitation goes to step=invitation, which needs a session of
 * the invited account (signed out: the sign-in page returns there; signed in
 * as someone else: a refusal that names nobody; as the account: the room,
 * "Invited by" the inviter, "Join <Room>" and "Decline", POSTs); anything
 * else gets "This link is invalid or has expired." on the sign-in page.
 */
/** How long the page waits before pressing Continue again after an early press (the link's gap is LINK_DELTA_S). */
const NOT_YET_RETRY_S = 8;

export default async function CallbackPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = typeof sp.token_hash === "string" ? sp.token_hash : "";
  const type = sp.type === "reset" ? "reset" : sp.type === "invite" ? "invite" : null;
  if (!type || !LINK_TOKEN_RE.test(token)) redirect("/login?error=link_invalid");

  if (type === "invite" && sp.step === "invitation") {
    let invitation: InvitationByLink | null = null;
    try {
      invitation = await invitationForLink(token);
    } catch {
      redirect("/login?error=link_failed");
    }
    if (!invitation) redirect("/login?error=link_invalid");
    return invitationPage(token, invitation, typeof sp.answer === "string" ? sp.answer : "");
  }

  const hidden = (
    <>
      <input type="hidden" name="token_hash" value={token} />
      <input type="hidden" name="type" value={type} />
    </>
  );
  const raw = Number(typeof sp.wait === "string" ? sp.wait : "");
  const urlWait = Number.isInteger(raw) && raw >= 0 && raw <= LINK_DELTA_S ? raw : LINK_DELTA_S;
  /**
   * The countdown of a step page: the real time left from the link's times in
   * the database (a plain read), so a reload continues it (ACC-8); the URL's
   * wait when they cannot be read.
   */
  const stepWait = async (step: "prepare" | "finish"): Promise<number> => {
    let times: Awaited<ReturnType<typeof inviteLinkTimes>> = null;
    try {
      times = await inviteLinkTimes(token);
    } catch {
      times = null;
    }
    return pageWaitSeconds(step, times, new Date(), urlWait);
  };

  // A reset link that Continue has just begun: an ordinary link now, step 1 after δ.
  if (type === "invite" && sp.step === "prepare") {
    const wait = await stepWait("prepare");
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
    const wait = await stepWait("finish");
    return (
      <CenteredCard title="Preparing your account">
        <form action={finishFromLink} className="flex flex-col gap-3 [&>button]:w-full">
          {hidden}
          <FinishCountdown seconds={wait} />
        </form>
      </CenteredCard>
    );
  }

  // Pressed before the link's first δ had passed (an emailed link is often opened within seconds): no error to
  // read and no button to find again. The page waits and presses Continue itself; an early press is refused again.
  if (sp.notice === "not_yet") {
    return (
      <CenteredCard title={type === "reset" ? "Set a new password" : "Set your password"}>
        <p className="m-0 text-text2">Your link is almost ready.</p>
        <form action={continueFromLink} className="flex flex-col gap-3 [&>button]:w-full">
          {hidden}
          <FinishCountdown seconds={NOT_YET_RETRY_S} />
        </form>
      </CenteredCard>
    );
  }

  return (
    <CenteredCard title={type === "reset" ? "Set a new password" : LINK_PAGE.title}>
      <p className="m-0 text-text2">
        {type === "reset" ? "Continue to set a new password for TMS. Your current password stops working when you continue." : LINK_PAGE.body}
      </p>
      <form action={continueFromLink} className="flex flex-col [&>button]:w-full">
        {hidden}
        <SubmitButton>Continue</SubmitButton>
      </form>
    </CenteredCard>
  );
}

/** The acceptance page of a room invitation (see CallbackPage). */
async function invitationPage(token: string, invitation: InvitationByLink, answer: string) {
  const session = await getSessionContext();
  const back = `/auth/callback?${new URLSearchParams({ token_hash: token, type: "invite", step: "invitation" }).toString()}`;
  if (!session) redirect(`/login?${new URLSearchParams({ next: back }).toString()}`);
  const room = invitation.roomName;
  const card = (title: string, line: string, home = true) => (
    <CenteredCard title={title}>
      <p className="m-0 text-text2">{line}</p>
      {home ? (
        <Link href="/" className="text-secondary text-muted underline underline-offset-2 hover:text-text">
          Go to TMS
        </Link>
      ) : null}
    </CenteredCard>
  );
  if (invitation.userId !== session.userId) {
    return (
      <CenteredCard title="Invitation">
        <p className="m-0 text-text2">{JOIN_TEXT.wrongAccount}</p>
        <form action={signOut} className="flex flex-col [&>button]:w-full">
          <SubmitButton variant="secondary">Sign out</SubmitButton>
        </form>
      </CenteredCard>
    );
  }
  if (answer === "declined" && invitation.state === "used") return card("Invitation declined", JOIN_TEXT.declined);
  if (answer === "revoked") return card("Invitation", JOIN_TEXT.revoked);
  if (invitation.state === "expired") return card("Invitation", JOIN_TEXT.expired);
  if (invitation.state !== "open") return card("Invitation", JOIN_TEXT.used);

  const hidden = <input type="hidden" name="token_hash" value={token} />;
  return (
    <CenteredCard title={JOIN_TEXT.title(room)}>
      <p className="m-0 text-text2">{JOIN_TEXT.lead(room)}</p>
      <p className="m-0 text-secondary text-muted">{JOIN_TEXT.invitedBy(invitation.inviterName.trim() || FALLBACK_INVITER)}</p>
      <p className="m-0 text-secondary text-muted">{JOIN_TEXT.keeps}</p>
      {answer === "not_ready" ? (
        <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
          {JOIN_TEXT.notReady}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 [&_button]:w-full">
        <form action={joinRoomInvitation}>
          {hidden}
          <SubmitButton>{JOIN_TEXT.join(room)}</SubmitButton>
        </form>
        <form action={declineRoomInvitation}>
          {hidden}
          <SubmitButton variant="secondary">{JOIN_TEXT.decline}</SubmitButton>
        </form>
      </div>
    </CenteredCard>
  );
}
