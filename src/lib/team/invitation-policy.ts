// Room invitations of existing accounts (owner's decision, 2026-11-17;
// migration 0026). Pure, no I/O: the numbers, the delivery rule the database
// applies under its locks (room_invitation_delivery), and what the inviting
// admin is told, which must not depend on whether the address already had an
// account anywhere.
//
// The rule behind it: a room admin who invites an address learns one thing,
// "<Name> was invited", whatever is behind the address. A brand-new address
// gets a new account and a set-password link (0001c, unchanged); an existing
// account gets an invitation it must accept while signed in as itself, and
// nothing about it changes. When the invitation cannot or must not be sent
// (a platform administrator's address, a banned account, an address that is
// not the account's own any more, too many open invitations), the inviter is
// told exactly the same, and nothing goes out.
import type { EmailOutcome } from "./email-note";
import { roomOnProduct } from "./room-phrase";

/**
 * Open invitation links one account may have at a time, across all rooms. A
 * new one makes the oldest expire (room_invitation_link), so other rooms can
 * never starve a legitimate invitation; one room holds at most one invitation
 * per address.
 */
export const INVITATION_OPEN_CAP = 20;

/** After a decline, the room's "New invite link" sends nothing to that person for this long (the room is told the same as always). */
export const DECLINE_QUIET_DAYS = 30;

/** Links one invitation may be issued per day ("New invite link" pressed again and again); over it, nothing is sent. */
export const INVITATION_DAILY_CAP = 3;

/**
 * Link requests one pending row gets from a room admin per day, the invite
 * itself counted (0029, room_invitation_touch): the next is refused with
 * link_daily_cap. Counted from the room's own requests only, the same for a
 * new address and an existing account. A platform admin is never refused.
 */
export const ROOM_LINK_DAILY_CAP = 3;

/** Invitations one inviter who is not a platform admin may create per day, any room (0029, room_invitation_create: invite_daily_cap). */
export const INVITE_DAILY_CAP_PER_ADMIN = 50;

/**
 * Whether a room admin must be refused a link because email is not set up
 * (0029, review C1): the link would then be shown in their browser, and with
 * more than one live room on the platform it must go by email (or through a
 * platform admin) instead. A platform admin is never refused. `allowWithoutEmail`:
 * the operator's explicit INVITE_LINKS_WITHOUT_EMAIL=allow (a local or test
 * server only; docs/deployment.md).
 */
export function linksNeedEmail(f: { platform: boolean; emailReady: boolean; liveRooms: number; allowWithoutEmail: boolean }): boolean {
  return !f.platform && !f.emailReady && !f.allowWithoutEmail && f.liveRooms > 1;
}

/** The operator's override of linksNeedEmail: exactly "allow". */
export function linksWithoutEmailAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.INVITE_LINKS_WITHOUT_EMAIL?.trim() === "allow";
}

/**
 * The invite form's answer never comes sooner than this after the press, for
 * every kind of address: a new account (an Auth user is created, the account
 * locked) and an existing one (one row written) take different times, and the
 * difference must not tell them apart. Also used for the team actions on an
 * invited row. Tests run with 0 (NODE_ENV "test").
 */
export const INVITE_RESPONSE_FLOOR_MS = 1500;

export function responseFloorMs(nodeEnv: string | undefined = process.env.NODE_ENV): number {
  return nodeEnv === "test" ? 0 : INVITE_RESPONSE_FLOOR_MS;
}

/**
 * Runs `work` and resolves no earlier than `floorMs` after the start, with its
 * value or its error. A slower `work` is not cut short.
 */
export async function atLeast<T>(floorMs: number, work: () => Promise<T>, deps: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {}): Promise<T> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const start = now();
  const pad = async () => {
    const left = floorMs - (now() - start);
    if (left > 0) await sleep(left);
  };
  try {
    const value = await work();
    await pad();
    return value;
  } catch (e) {
    await pad();
    throw e;
  }
}

/** Why an invitation is not sent; logged as a code, never shown. */
export type DeliverySkip = "no_account" | "platform_admin" | "banned" | "address" | "member" | "declined_recently" | "daily_cap";

/** What room_invitation_link reads about the account, under its locks. */
export type DeliveryFacts = {
  /** An account is bound or found at the address (not deleted, not SSO). */
  account: boolean;
  isPlatformAdmin: boolean;
  /** Banned now. */
  banned: boolean;
  /** The ban is its own unfinished first invite (a pending claim): it can finish that and then accept. */
  pendingFirstInvite: boolean;
  /** The account's current Auth email is the invitation's address. */
  addressMatches: boolean;
  /** Already a member of the inviting room. */
  memberOfRoom: boolean;
  /** This room's invitation was declined fewer than DECLINE_QUIET_DAYS ago. */
  declinedRecently: boolean;
  /** Links this invitation had in the current one-day window. */
  sentToday: number;
};

/** The database's delivery rule, in the same order (migration 0026, room_invitation_delivery and room_invitation_link). */
export function invitationDelivery(f: DeliveryFacts): { deliver: true } | { deliver: false; reason: DeliverySkip } {
  if (!f.account) return { deliver: false, reason: "no_account" };
  if (f.declinedRecently) return { deliver: false, reason: "declined_recently" };
  if (f.isPlatformAdmin) return { deliver: false, reason: "platform_admin" };
  if (f.banned && !f.pendingFirstInvite) return { deliver: false, reason: "banned" };
  if (!f.addressMatches) return { deliver: false, reason: "address" };
  if (f.memberOfRoom) return { deliver: false, reason: "member" };
  if (f.sentToday >= INVITATION_DAILY_CAP) return { deliver: false, reason: "daily_cap" };
  return { deliver: true };
}

/**
 * The email outcome the inviter is told when nothing was sent on purpose: the
 * same as a successful send when email is set up, and nothing (the link is
 * then shown, as for any link) when it is not.
 */
export function silentEmailOutcome(to: string, emailReady: boolean): EmailOutcome {
  return emailReady ? { emailSent: true, emailTo: to } : { emailSent: false };
}

/** What the invite form shows after a successful invite: one shape for every outcome. */
export type InviteSuccess = { memberId: string; inviteLink?: string; notice?: string } & EmailOutcome;

/**
 * The invite action's result on success. `link`: what may go to the browser
 * (only when email is not set up: linkForBrowser); `notice`: for a platform
 * admin only. Nothing in it says what kind of account was behind the address.
 */
export function inviteSuccess(input: { memberId: string; link: string | undefined; mail: EmailOutcome; notice?: string }): InviteSuccess {
  return { ...(input.link ? { inviteLink: input.link } : {}), memberId: input.memberId, ...(input.notice ? { notice: input.notice } : {}), ...input.mail };
}

/**
 * What a room admin is told about the email of a link: when email is set up,
 * always that it went out (a failure, or a send the server held back, would
 * otherwise separate one kind of address from another; the truth is stored
 * for platform admins: deliveryState); when it is not, nothing, and the link
 * is shown. A platform admin is told what really happened.
 */
export function inviterMailView(actual: EmailOutcome, to: string, emailReady: boolean, platform: boolean): EmailOutcome {
  return platform ? actual : silentEmailOutcome(to, emailReady);
}

export type DeliveryState = "delivered" | "failed" | "suppressed";

/** What is stored for platform admins about one link's email; null when email is not set up (nothing was tried). */
export function deliveryState(delivered: boolean, actual: EmailOutcome, emailReady: boolean): DeliveryState | null {
  if (!emailReady) return null;
  if (!delivered) return "suppressed";
  return actual.emailSent ? "delivered" : "failed";
}

export const DELIVERY_LABEL: Record<DeliveryState, string> = { delivered: "Sent", failed: "Sending failed", suppressed: "Not sent" };

/**
 * The one page every type=invite link shows before Continue: a new account's
 * link, a room invitation's, and one that opens nothing look the same until
 * the holder presses Continue (src/app/auth/callback/page.tsx).
 */
export const LINK_PAGE = { title: "Continue to TMS", body: "Press Continue to go on. This link works once." } as const;

/**
 * The acceptance page's buttons and lines (src/app/auth/callback/page.tsx).
 * The room is the subject; the inviter's name, which anyone may type into a
 * profile, comes second, after "Invited by", so it cannot pose as the sender.
 */
export const JOIN_TEXT = {
  title: (room: string) => `Join ${room}`,
  lead: (room: string) => `You were invited to join ${roomOnProduct(room)}.`,
  invitedBy: (inviter: string) => `Invited by ${inviter}`,
  keeps: "Joining adds this company to your account. Your password and your other companies stay as they are.",
  join: (room: string) => `Join ${room}`,
  decline: "Decline",
  wrongAccount: "This invitation is for a different account. Sign out and sign in with the invited address.",
  used: "This invitation link has already been used or is no longer valid. Ask the company's administrator for a new one.",
  expired: "This invitation link has expired. Ask the company's administrator for a new one.",
  notReady: "Set your password first, then open this link again.",
  revoked: "This invitation is no longer valid. Ask for a new one.",
  declined: "You declined the invitation. Nothing about your account changed.",
} as const;

/**
 * The team actions on a member row (Edit, Deactivate, Activate) answer no
 * sooner than this: the row may be a room invitation, written by another path
 * than a membership, and the time must not tell which.
 */
export const TEAM_CHANGE_FLOOR_MS = 600;

export function changeFloorMs(nodeEnv: string | undefined = process.env.NODE_ENV): number {
  return nodeEnv === "test" ? 0 : TEAM_CHANGE_FLOOR_MS;
}
