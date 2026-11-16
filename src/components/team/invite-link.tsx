"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { FIELD_CLASS } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { platformShowLink } from "@/lib/actions/platform-links";
import { regenerateInviteLink, type NewLinkResult } from "@/lib/actions/team";
import { errorMessage } from "@/lib/errors/messages";
import { EMAILED_LIFETIME_NOTE, emailedNote, emailFailedNote, SHOWN_AFTER_FAILURE_NOTE, type EmailOutcome } from "@/lib/team/email-note";
import { LINK_DELTA_S, LINK_MAX_AGE_S } from "@/lib/team/link-timing";

/** The line a link view carries when email is not set up (no RESEND_API_KEY or EMAIL_FROM on the server). */
export const LINK_NOTE = "Email is not set up yet: copy this link and send it to the person yourself. It works once.";

/** The invite form's line before sending, when email is set up. */
export const LINK_EMAIL_NOTE = "We email the person a one-time link. It works once.";

/** Under "Show link": what pressing it does. */
export const SHOW_LINK_NOTE = "Show link makes a new link for you to pass on yourself; the one we tried to email stops working.";

/** When a new link starts and stops working, from the link rules themselves; under every link shown (m4). */
export const LINK_TIMING_NOTE = `The link starts working ${LINK_DELTA_S} seconds after it was made and stays valid for ${Math.round(LINK_MAX_AGE_S / 86400)} days.`;

/**
 * A one-time link shown once, with a copy button. It lives only in this
 * component's props: never stored. Reached only when email is not set up, or
 * after a platform admin's "Show link" (`note` says so).
 */
export function InviteLink({ link, note = LINK_NOTE }: { link: string; note?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // No clipboard permission: select the text so Cmd+C works.
      input.current?.select();
      setCopied(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <p className="m-0 text-secondary text-text2">{note}</p>
      <div className="flex gap-2">
        <input
          ref={input}
          readOnly
          value={link}
          aria-label="One-time link"
          onFocus={(e) => e.currentTarget.select()}
          className={`${FIELD_CLASS} num min-w-0 flex-1 text-secondary`}
        />
        <Button variant="primary" onClick={copy}>
          Copy
        </Button>
      </div>
      <p className="m-0 text-secondary text-muted">{LINK_TIMING_NOTE}</p>
      {copied === true ? (
        <p role="status" className="m-0 text-secondary text-ok">
          Copied
        </p>
      ) : copied === false ? (
        <p role="status" className="m-0 text-secondary text-text2">
          Press Cmd+C to copy the selected link.
        </p>
      ) : null}
    </div>
  );
}

/** What an action said about its link: the link itself only when email is not set up. */
export type LinkState = { inviteLink?: string } & Partial<EmailOutcome>;

/**
 * What became of a one-time link an action just issued:
 * - email not set up: the link, to copy (as before);
 * - emailed: the address and the link's lifetime, no link;
 * - email set up but sending failed: why, "Send again" (`resend`: issues a new
 *   link and emails it), and for a platform admin only "Show link" (`showLink`:
 *   issues a new link and returns it unsent; the last resort).
 * A room admin never sees a link while email is set up.
 */
export function LinkOutcome({ result, resend, showLink }: { result: LinkState; resend?: () => Promise<LinkState>; showLink?: () => Promise<{ inviteLink: string }> }) {
  const [state, setState] = useState<LinkState>(result);
  const [shown, setShown] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (work: () => Promise<void>) => {
    setError(null);
    start(async () => {
      try {
        await work();
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  if (shown) return <InviteLink link={shown} note={SHOWN_AFTER_FAILURE_NOTE} />;
  if (state.inviteLink) return <InviteLink link={state.inviteLink} />;
  if (state.emailSent && state.emailTo) {
    return (
      <div role="status" className="flex flex-col gap-1.5">
        <p className="m-0 text-text">{emailedNote(state.emailTo)}</p>
        <p className="m-0 text-secondary text-muted">{EMAILED_LIFETIME_NOTE}</p>
      </div>
    );
  }
  if (!state.emailFailed) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p role="alert" className="m-0 rounded-control bg-pill-bg px-2.5 py-2 text-pill-fg">
        {emailFailedNote(state.emailTo)}
      </p>
      {resend || showLink ? (
        <div className="flex gap-2">
          {resend ? (
            <Button variant="primary" onClick={() => run(async () => setState(await resend()))} disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Spinner label="Working" /> : null}
              Send again
            </Button>
          ) : null}
          {showLink ? (
            <Button onClick={() => run(async () => setShown((await showLink()).inviteLink))} disabled={pending}>
              Show link
            </Button>
          ) : null}
        </div>
      ) : null}
      {showLink ? <p className="m-0 text-secondary text-muted">{SHOW_LINK_NOTE}</p> : null}
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The link button in the member panel. "New invite link" for an account without
 * a password; "Reset access" (platform admins, an account with a password).
 * When `voids` is set, the press first asks for confirmation: the person's
 * password, sessions and earlier links stop working. `platform`: the viewer is
 * a platform admin, who also gets "Show link" when the email fails.
 */
export function NewLinkButton({
  memberId,
  label,
  voids,
  name,
  platform = false,
}: {
  memberId: string;
  label: "New invite link" | "Reset access";
  voids: boolean;
  name: string;
  platform?: boolean;
}) {
  const roomId = useRoomId();
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [issued, setIssued] = useState<NewLinkResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const issue = () => {
    setError(null);
    start(async () => {
      try {
        const res = await regenerateInviteLink(roomId, memberId);
        setConfirming(false);
        setIssued(res);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  if (issued) {
    return (
      <LinkOutcome
        result={issued}
        resend={() => regenerateInviteLink(roomId, memberId)}
        showLink={platform ? () => platformShowLink(roomId, memberId) : undefined}
      />
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {voids && confirming ? (
        <>
          <p className="m-0 text-text2">{name}&apos;s password, sessions and earlier links stop working at once, and the account stays locked until they set a new password with the new link.</p>
          <div className="flex gap-2 [&>*]:flex-1">
            <Button onClick={() => setConfirming(false)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="danger" onClick={issue} disabled={pending} aria-busy={pending || undefined}>
              {pending ? <Spinner label="Working" /> : null}
              {label}
            </Button>
          </div>
        </>
      ) : (
        <Button onClick={voids ? () => setConfirming(true) : issue} disabled={pending} aria-busy={pending || undefined}>
          {pending ? <Spinner label="Working" /> : null}
          {label}
        </Button>
      )}
      {error ? (
        <p role="alert" className="m-0 text-secondary font-semibold text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
