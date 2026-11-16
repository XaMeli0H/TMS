// The two emails that carry our one-time link: an invite and an access reset.
// Pure. Plain and short: no images, no tracking, no external assets. Every
// interpolated value is escaped in the HTML part; the link goes in as the
// invite flow made it (only HTML-escaped inside the attribute and the text).
import { LINK_MAX_AGE_S } from "@/lib/team/link-timing";

export type LinkEmailKind = "invite" | "reset";

export type LinkEmailInput = { kind: LinkEmailKind; inviterName: string; roomName: string; link: string };

export type BuiltEmail = { subject: string; text: string; html: string };

/** When the inviter has no name on their profile. */
export const FALLBACK_INVITER = "A TMS administrator";

const LINK_DAYS = Math.round(LINK_MAX_AGE_S / 86400);
export const LINK_LIFETIME_LINE = `This link works once and expires in ${LINK_DAYS} days.`;
export const IGNORE_LINE = "If you did not expect this, ignore this email.";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** One line of plain text: no control characters (line breaks included). */
function oneLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

export function buildLinkEmail(input: LinkEmailInput): BuiltEmail {
  const inviter = oneLine(input.inviterName) || FALLBACK_INVITER;
  const room = oneLine(input.roomName) || "your company";
  const link = input.link;
  const lead = input.kind === "invite" ? `${inviter} invited you to ${room} in TMS` : `${inviter} reset your access to ${room} in TMS`;
  const action = input.kind === "invite" ? "Set your password" : "Set a new password";

  const text = [`${lead}.`, "", `${action}: ${link}`, "", LINK_LIFETIME_LINE, IGNORE_LINE, ""].join("\n");

  const p = 'style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px"';
  const muted = 'style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px"';
  const html = [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><title>' + escapeHtml(lead) + "</title></head><body>",
    `<p ${p}>${escapeHtml(lead)}.</p>`,
    `<p ${p}><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;border:1px solid;border-radius:6px;font-weight:bold;text-decoration:none">${action}</a></p>`,
    `<p ${muted}>Or open this address: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    `<p ${muted}>${LINK_LIFETIME_LINE}</p>`,
    `<p ${muted}>${IGNORE_LINE}</p>`,
    "</body></html>",
  ].join("\n");

  return { subject: lead, text, html };
}
