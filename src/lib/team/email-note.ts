// What an invite or reset action tells the admin about the email that carried
// the one-time link, and the line the link view shows for it. Pure; shared by
// the actions (src/lib/actions/team.ts, platform-rooms.ts) and the link view
// (src/components/team/invite-link.tsx). Never holds the link.
import type { SendResult } from "@/lib/email/send";

/** Shown when the email could not be sent although email is set up. */
export const EMAIL_FAILED_NOTE = "We could not email the link. Copy it and pass it on.";

export function emailedNote(address: string): string {
  return `We emailed the link to ${address}. You can also copy it here.`;
}

/**
 * The fields an action adds to its result: `emailSent`, the address when it
 * was sent, and a line for the admin when sending failed. Email not set up:
 * `emailSent: false` and nothing else (the link view keeps its usual note).
 */
export type EmailOutcome = { emailSent: boolean; emailTo?: string; emailError?: string };

export function emailOutcome(result: SendResult, to: string): EmailOutcome {
  if (result.sent) return { emailSent: true, emailTo: to };
  if (result.reason === "not_configured") return { emailSent: false };
  return { emailSent: false, emailError: EMAIL_FAILED_NOTE };
}
