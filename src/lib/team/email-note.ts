// What an invite or reset action tells the admin about the email that carried
// the one-time link, and the lines the link view shows for it. Pure; shared by
// the actions (src/lib/actions/team.ts, platform-rooms.ts, platform-links.ts)
// and the link view (src/components/team/invite-link.tsx). Never holds the link.
//
// The owner's rule: everything goes through the person's email. When email is
// set up, the browser never receives a link that was emailed (or that should
// have been): the action strips it on the server (linkForBrowser). Only when
// email is not set up at all (local development, the e2e suite) is the link
// returned and shown, as before.
import type { SendResult } from "@/lib/email/send";
import { LINK_MAX_AGE_S } from "@/lib/team/link-timing";

const LINK_DAYS = Math.round(LINK_MAX_AGE_S / 86400);

/** Under "We emailed the link to …": the link's real lifetime (src/lib/team/link-timing.ts). */
export const EMAILED_LIFETIME_NOTE = `It works once and expires in ${LINK_DAYS} days. If it does not arrive, send a new one.`;

/** Above a link a platform admin chose to see after sending failed ("Show link"). */
export const SHOWN_AFTER_FAILURE_NOTE = "Copy this link and pass it on yourself. It works once.";

export function emailedNote(address: string): string {
  return `We emailed the link to ${address}.`;
}

/** Sending failed although email is set up; `address` is missing only when it could not be read. */
export function emailFailedNote(address?: string): string {
  return address ? `We could not email the link to ${address}. Check the address and send a new link.` : "We could not email the link. Check the address and send a new link.";
}

/**
 * The fields an action adds to its result: `emailSent`, the address, and
 * `emailFailed` when email is set up but sending failed. Email not set up:
 * `emailSent: false` and nothing else (the link is then shown as before).
 */
export type EmailOutcome = { emailSent: boolean; emailTo?: string; emailFailed?: boolean };

export function emailOutcome(result: SendResult, to: string): EmailOutcome {
  if (result.sent) return { emailSent: true, emailTo: to };
  if (result.reason === "not_configured") return { emailSent: false };
  return to ? { emailSent: false, emailFailed: true, emailTo: to } : { emailSent: false, emailFailed: true };
}

/**
 * The link as the action may return it to the browser: only when email is not
 * set up. Emailed, or meant to be emailed and failed: undefined, so the link
 * never leaves the server (a platform admin can ask for one separately, which
 * issues a new link: src/lib/actions/platform-links.ts, platformShowLink).
 */
export function linkForBrowser(link: string, outcome: EmailOutcome): string | undefined {
  return outcome.emailSent || outcome.emailFailed ? undefined : link;
}
