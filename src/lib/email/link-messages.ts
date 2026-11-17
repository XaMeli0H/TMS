// The emails that carry our one-time link: an invite, an access reset by an
// admin, a room invitation of an account that already exists (migration 0026:
// accepted while signed in, nothing on the account changes), and a password
// reset the person asked for themselves ("Forgot password",
// src/lib/platform/password-reset.ts). Pure. Plain and short: no images, no tracking, no external assets. Every
// interpolated value is escaped in the HTML part; the link goes in as the
// invite flow made it (only HTML-escaped inside the attribute and the text).
import { LINK_MAX_AGE_S, SELF_RESET_MAX_AGE_S } from "@/lib/team/link-timing";
import { roomOnProduct } from "@/lib/team/room-phrase";

export type LinkEmailKind = "invite" | "reset" | "join" | "self_reset";

/** An admin's invite or reset names the admin and the room; the person's own request names nobody. */
export type LinkEmailInput =
  | { kind: "invite" | "reset" | "join"; inviterName: string; roomName: string; link: string }
  | { kind: "self_reset"; link: string };

export type BuiltEmail = { subject: string; text: string; html: string };

/** When the inviter has no name on their profile. */
export const FALLBACK_INVITER = "A TMS administrator";

const LINK_DAYS = Math.round(LINK_MAX_AGE_S / 86400);
export const LINK_LIFETIME_LINE = `This link works once and expires in ${LINK_DAYS} days.`;
export const IGNORE_LINE = "If you did not expect this, ignore this email.";

/** The self-service lead line. */
export const SELF_RESET_LEAD = "You asked to set a new password for TMS";
const SELF_RESET_MINUTES = Math.round(SELF_RESET_MAX_AGE_S / 60);
export const SELF_RESET_LIFETIME_LINE =
  SELF_RESET_MINUTES === 60 ? "This link works once and expires in 1 hour." : `This link works once and expires in ${SELF_RESET_MINUTES} minutes.`;
/** Asking for a link changes nothing on the account (migration 0021): the old password works until the link is used. */
export const SELF_RESET_IGNORE_LINE = "If you did not ask for this, ignore this email: your password stays as it is.";

/** A room invitation: how it is accepted, and that nothing changes until then. */
export const JOIN_SIGN_IN_LINE = "Sign in with your TMS account to accept or decline. Your password and your other companies stay as they are.";
export const JOIN_IGNORE_LINE = "If you do not want to join, decline or ignore this email.";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** One line of plain text: no control characters (line breaks included). */
function oneLine(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

function leadOf(input: LinkEmailInput): string {
  if (input.kind === "self_reset") return SELF_RESET_LEAD;
  const inviter = oneLine(input.inviterName) || FALLBACK_INVITER;
  // "<Room> on TMS", or "TMS" alone for a room named like the product (no "TMS on TMS").
  const room = roomOnProduct(oneLine(input.roomName) || "your company");
  // A room invitation names the room first; the inviter, whose name anyone may type into a profile, only after "Invited by".
  if (input.kind === "join") return joinLead(input.roomName);
  return input.kind === "invite" ? `${inviter} invited you to join ${room}` : `${inviter} reset your access to ${room}`;
}

/** A room invitation's lead and subject: the room, never the inviter. */
function joinLead(roomName: string): string {
  return `You were invited to join ${roomOnProduct(oneLine(roomName) || "a company")}`;
}

/** The subject: the lead, except for a room invitation (which names the room, not the inviter) and a self-service reset. */
function subjectOf(input: LinkEmailInput, lead: string): string {
  if (input.kind === "self_reset") return "Set a new password for TMS";
  if (input.kind === "join") return joinLead(input.roomName);
  return lead;
}

export function buildLinkEmail(input: LinkEmailInput): BuiltEmail {
  const link = input.link;
  const lead = leadOf(input);
  const action = input.kind === "invite" ? "Set your password" : input.kind === "join" ? "Review the invitation" : "Set a new password";
  const lifetime = input.kind === "self_reset" ? SELF_RESET_LIFETIME_LINE : LINK_LIFETIME_LINE;
  const ignore = input.kind === "self_reset" ? SELF_RESET_IGNORE_LINE : input.kind === "join" ? JOIN_IGNORE_LINE : IGNORE_LINE;
  const subject = subjectOf(input, lead);
  const extra = input.kind === "join" ? [`Invited by ${oneLine(input.inviterName) || FALLBACK_INVITER}.`, JOIN_SIGN_IN_LINE] : [];

  const text = [`${lead}.`, ...extra, "", `${action}: ${link}`, "", lifetime, ignore, ""].join("\n");

  const p = 'style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:22px"';
  const muted = 'style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px"';
  const html = [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><title>' + escapeHtml(lead) + "</title></head><body>",
    `<p ${p}>${escapeHtml(lead)}.</p>`,
    ...extra.map((line) => `<p ${p}>${escapeHtml(line)}</p>`),
    `<p ${p}><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;border:1px solid;border-radius:6px;font-weight:bold;text-decoration:none">${action}</a></p>`,
    `<p ${muted}>Or open this address: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
    `<p ${muted}>${lifetime}</p>`,
    `<p ${muted}>${escapeHtml(ignore)}</p>`,
    "</body></html>",
  ].join("\n");

  return { subject, text, html };
}
