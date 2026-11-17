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

  it("an admin's link reads as before", async () => {
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByRole("heading", { level: 1, name: "Set your password" })).toBeInTheDocument();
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
    const to = await redirectOf({ token_hash: TOKEN, type: "invite" });
    expect(to).toBe(`/login?${new URLSearchParams({ next: `/auth/callback?token_hash=${TOKEN}&type=invite` }).toString()}`);
  });

  it("signed in as another account: a neutral refusal that names nobody, and Sign out", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-someone-else" };
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByText("This invitation is for a different account. Sign out and sign in with the invited address.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByText(/North Freight/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Join/ })).not.toBeInTheDocument();
  });

  it("signed in as the invited account: the room, the inviter, Join <Room> and Decline, each posting the token", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByRole("heading", { level: 1, name: "Join North Freight" })).toBeInTheDocument();
    expect(screen.getByText("Ann Admin invited you to join North Freight in TMS.")).toBeInTheDocument();
    expect(screen.getByText(/Your password and your other companies stay as they are/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join North Freight" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    const tokens = [...document.querySelectorAll<HTMLInputElement>("input[type=hidden][name=token_hash]")].map((i) => i.value);
    expect(tokens).toEqual([TOKEN, TOKEN]);
  });

  it("an inviter without a name reads as an administrator", async () => {
    invitationForLink.mockResolvedValue({ ...open, inviterName: " " });
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByText("A TMS administrator invited you to join North Freight in TMS.")).toBeInTheDocument();
  });

  it.each([
    ["used", "This invitation link has already been used or is no longer valid. Ask the company's administrator for a new one."],
    ["void", "This invitation link has already been used or is no longer valid. Ask the company's administrator for a new one."],
    ["expired", "This invitation link has expired. Ask the company's administrator for a new one."],
  ] as const)("a %s link: no buttons, a plain line", async (state, line) => {
    invitationForLink.mockResolvedValue({ ...open, state });
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("after Decline: says so", async () => {
    invitationForLink.mockResolvedValue({ ...open, state: "used" });
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", answer: "declined" });
    expect(screen.getByRole("heading", { level: 1, name: "Invitation declined" })).toBeInTheDocument();
  });

  it("an account still finishing its own first invite is told to set its password first", async () => {
    invitationForLink.mockResolvedValue(open);
    session = { userId: "u-invited" };
    await page({ token_hash: TOKEN, type: "invite", answer: "not_ready" });
    expect(screen.getByRole("alert")).toHaveTextContent("Set your password first, then open this link again.");
  });

  it("a link that is not an invitation's is the ordinary set-password page", async () => {
    session = { userId: "u-anyone" };
    await page({ token_hash: TOKEN, type: "invite" });
    expect(screen.getByRole("heading", { level: 1, name: "Set your password" })).toBeInTheDocument();
  });
});
