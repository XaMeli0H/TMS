// /auth/callback for a self-service link (type=reset): a GET changes nothing,
// Continue posts the reset type; after Continue the page counts down δ before
// step 1 of the now ordinary link. Any other type goes back to sign-in.
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/auth", () => ({ continueFromLink: vi.fn(), finishFromLink: vi.fn(), signOut: vi.fn() }));
vi.mock("@/lib/actions/invitations", () => ({ joinRoomInvitation: vi.fn(), declineRoomInvitation: vi.fn() }));
type Invitation = { invitationId: string; userId: string | null; roomName: string; inviterName: string; state: "open" | "used" | "void" | "expired" };
const invitationForLink = vi.fn<(token: string) => Promise<Invitation | null>>(async () => null);
vi.mock("@/lib/platform/room-invitations", () => ({ invitationForLink: (token: string) => invitationForLink(token) }));
let session: { userId: string } | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session }));
const inviteLinkTimes = vi.fn<(token: string) => Promise<{ issuedAt: string; preparedAt: string | null } | null>>(async () => null);
vi.mock("@/lib/platform/invites", () => ({ inviteLinkTimes: (token: string) => inviteLinkTimes(token) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

import CallbackPage from "./page";

const TOKEN = "A".repeat(43);
const page = async (sp: Record<string, string>) => render(await CallbackPage({ searchParams: Promise.resolve(sp) }));
const hidden = (name: string) => document.querySelector<HTMLInputElement>(`input[type=hidden][name=${name}]`)?.value;

describe("CallbackPage with a self-service link", () => {
  it("type=reset: Set a new password, and Continue posts the reset type", async () => {
    await page({ token_hash: TOKEN, type: "reset" });
    expect(screen.getByRole("heading", { level: 1, name: "Set a new password" })).toBeInTheDocument();
    expect(screen.getByText("Continue to set a new password for TMS. Your current password stops working when you continue.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(hidden("type")).toBe("reset");
    expect(hidden("token_hash")).toBe(TOKEN);
  });

  it("after Continue: the countdown to step 1, posting the ordinary type", async () => {
    await page({ token_hash: TOKEN, type: "invite", step: "prepare", wait: "20" });
    expect(screen.getByRole("heading", { level: 1, name: "Preparing your account" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Continuing in 20 s.");
    expect(hidden("type")).toBe("invite");
  });

  it("an admin's link: the one neutral page every type=invite link shows before Continue", async () => {
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByRole("heading", { level: 1, name: "Continue to TMS" })).toBeInTheDocument();
    expect(hidden("type")).toBe("invite");
  });

  it("an early press: no error, the page says the link is almost ready and counts down to press Continue itself", async () => {
    await page({ token_hash: TOKEN, type: "invite", notice: "not_yet" });
    expect(screen.getByRole("heading", { level: 1, name: "Set your password" })).toBeInTheDocument();
    expect(screen.getByText("Your link is almost ready.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Continuing in 8 s.");
    expect(hidden("type")).toBe("invite");
    expect(hidden("token_hash")).toBe(TOKEN);
  });

  it("ACC-8: a reload counts down the real time left, from the database, not the URL's wait again", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-17T12:00:30Z") });
    try {
      inviteLinkTimes.mockResolvedValueOnce({ issuedAt: "2026-11-17T11:59:00Z", preparedAt: "2026-11-17T12:00:18Z" });
      await page({ token_hash: TOKEN, type: "invite", step: "finish", wait: "20" });
      expect(inviteLinkTimes).toHaveBeenLastCalledWith(TOKEN);
      expect(screen.getByRole("status")).toHaveTextContent("Continuing in 8 s.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ACC-8: without the database's times the URL's wait stands", async () => {
    inviteLinkTimes.mockRejectedValueOnce(new Error("down"));
    await page({ token_hash: TOKEN, type: "invite", step: "finish", wait: "12" });
    expect(screen.getByRole("status")).toHaveTextContent("Continuing in 12 s.");
  });

  it("another type is refused", async () => {
    await expect(CallbackPage({ searchParams: Promise.resolve({ token_hash: TOKEN, type: "recovery" }) })).rejects.toMatchObject({ to: "/login?error=link_invalid" });
  });
});

describe("CallbackPage with a room invitation's link (migration 0026)", () => {
  const open: Invitation = { invitationId: "i1", userId: "u-invited", roomName: "North Freight", inviterName: "Ann Admin", state: "open" };
  const redirectOf = async (sp: Record<string, string>) => {
    try {
      await page(sp);
    } catch (e) {
      return (e as { to?: string }).to;
    }
    return undefined;
  };
  afterEach(() => {
    invitationForLink.mockReset().mockResolvedValue(null);
    session = null;
  });

  it("signed out: the sign-in page, returning to this very page", async () => {
    invitationForLink.mockResolvedValue(open);
    const to = await redirectOf({ token_hash: TOKEN, type: "invite", step: "invitation" });
    expect(to).toBe(`/login?${new URLSearchParams({ next: `/auth/callback?token_hash=${TOKEN}&type=invite&step=invitation` }).toString()}`);
  });

  it("signed in as another account: a neutral refusal that names nobody, and Sign out", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-someone-else" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation" });
    expect(screen.getByText("This invitation is for a different account. Sign out and sign in with the invited address.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByText(/North Freight/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Join/ })).not.toBeInTheDocument();
  });

  it("signed in as the invited account: the room, the inviter, Join <Room> and Decline, each posting the token", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation" });
    expect(screen.getByRole("heading", { level: 1, name: "Join North Freight" })).toBeInTheDocument();
    expect(screen.getByText("You were invited to join North Freight in TMS.")).toBeInTheDocument();
    expect(screen.getByText("Invited by Ann Admin")).toBeInTheDocument();
    expect(screen.getByText(/Your password and your other companies stay as they are/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join North Freight" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    const tokens = [...document.querySelectorAll<HTMLInputElement>("input[type=hidden][name=token_hash]")].map((i) => i.value);
    expect(tokens).toEqual([TOKEN, TOKEN]);
  });

  it("an inviter without a name reads as an administrator", async () => {
    invitationForLink.mockResolvedValue({ ...open, inviterName: " " });
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation" });
    expect(screen.getByText("Invited by A TMS administrator")).toBeInTheDocument();
  });

  it.each([
    ["used", "This invitation link has already been used or is no longer valid. Ask the company's administrator for a new one."],
    ["void", "This invitation link has already been used or is no longer valid. Ask the company's administrator for a new one."],
    ["expired", "This invitation link has expired. Ask the company's administrator for a new one."],
  ] as const)("a %s link: no buttons, a plain line", async (state, line) => {
    invitationForLink.mockResolvedValue({ ...open, state });
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation" });
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("after Decline: says so", async () => {
    invitationForLink.mockResolvedValue({ ...open, state: "used" });
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation", answer: "declined" });
    expect(screen.getByRole("heading", { level: 1, name: "Invitation declined" })).toBeInTheDocument();
  });

  it("an account still finishing its own first invite is told to set its password first", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation", answer: "not_ready" });
    expect(screen.getByRole("alert")).toHaveTextContent("Set your password first, then open this link again.");
  });

  it("the invitation step for a token that is no invitation's: the neutral invalid-link answer", async () => {
    session = { userId: "u-anyone" };
    expect(await redirectOf({ token_hash: TOKEN, type: "invite", step: "invitation" })).toBe("/login?error=link_invalid");
  });

  it("an invitation the inviter may no longer grant: no longer valid, no buttons", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", step: "invitation", answer: "revoked" });
    expect(screen.getByText("This invitation is no longer valid. Ask for a new one.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("before Continue, the GET is the same page for an invitation's link, a new account's and a dead one, signed in or not, and reads nothing", async () => {
    const html: string[] = [];
    for (const [inv, who] of [[open, null], [open, { userId: "u-invited" }], [open, { userId: "u-other" }], [null, null], [null, { userId: "u-x" }]] as const) {
      invitationForLink.mockResolvedValue(inv);
      session = who;
      const { container, unmount } = await page({ token_hash: TOKEN, type: "invite" });
      html.push(container.innerHTML);
      unmount();
    }
    expect(new Set(html).size).toBe(1);
    expect(html[0]).toContain("Continue to TMS");
    expect(invitationForLink).not.toHaveBeenCalled();
  });
});
