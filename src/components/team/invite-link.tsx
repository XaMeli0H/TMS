"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { useRoomId } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { FIELD_CLASS } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { regenerateInviteLink, type NewLinkResult } from "@/lib/actions/team";
import { errorMessage } from "@/lib/errors/messages";
import { emailedNote, type EmailOutcome } from "@/lib/team/email-note";
import { LINK_DELTA_S, LINK_MAX_AGE_S } from "@/lib/team/link-timing";

/** The line a link view carries when email is not set up (no RESEND_API_KEY or EMAIL_FROM on the server). */
export const LINK_NOTE = "Email is not set up yet: copy this link and send it to the person yourself. It works once.";

/** The invite form's line before sending, when email is set up. */
export const LINK_EMAIL_NOTE = "We email the person a one-time link, and you can also copy it here. It works once.";

/** The line above a shown link: emailed, could not be emailed, or email not set up. */
export function linkEmailLine(email?: Partial<EmailOutcome>): string {
  if (email?.emailSent && email.emailTo) return emailedNote(email.emailTo);
  if (email?.emailError) return email.emailError;
  return LINK_NOTE;
}

/** When a new link starts and stops working, from the link rules themselves; under every link shown (m4). */
export const LINK_TIMING_NOTE = `The link starts working ${LINK_DELTA_S} seconds after it was made and stays valid for ${Math.round(LINK_MAX_AGE_S / 86400)} days.`;

/**
 * A one-time link shown once, with a copy button. It lives only in this
 * component's props: never stored. `email`: what the action says about the
 * email that also carried it (absent: email not set up).
 */
export function InviteLink({ link, email }: { link: string; email?: Partial<EmailOutcome> }) {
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
      <p className="m-0 text-secondary text-text2">{linkEmailLine(email)}</p>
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

/**
 * The link button in the member panel. "New invite link" for an account without
 * a password; "Reset access" (platform admins, an account with a password).
 * When `voids` is set, the press first asks for confirmation: the person's
 * password, sessions and earlier links stop working.
 */
export function NewLinkButton({ memberId, label, voids, name }: { memberId: string; label: "New invite link" | "Reset access"; voids: boolean; name: string }) {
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

  if (issued) return <InviteLink link={issued.inviteLink} email={issued} />;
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
