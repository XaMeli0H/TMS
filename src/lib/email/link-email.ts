// Emails a one-time link that the invite flow has just issued. Server only.
// Call after the link exists: whatever happens here, the link stands. The
// action then returns the link to the browser only when email is not set up
// (linkForBrowser, src/lib/team/email-note.ts). Never throws.
import "server-only";
import { emailOutcome, type EmailOutcome } from "@/lib/team/email-note";
import { buildLinkEmail, type LinkEmailInput } from "./link-messages";
import { sendEmail } from "./send";

export async function emailLink(input: LinkEmailInput & { to: string }): Promise<EmailOutcome> {
  try {
    const { to, ...message } = input;
    return emailOutcome(await sendEmail({ to, ...buildLinkEmail(message as LinkEmailInput) }), to);
  } catch (e) {
    // sendEmail does not throw; this only guards the invite against a bug here.
    console.error("[email] link email failed:", e instanceof Error ? e.name : "unknown");
    return emailOutcome({ sent: false, reason: "unavailable" }, input.to);
  }
}
