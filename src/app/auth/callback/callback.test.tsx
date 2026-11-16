// /auth/callback for a self-service link (type=reset): a GET changes nothing,
// Continue posts the reset type; after Continue the page counts down δ before
// step 1 of the now ordinary link. Any other type goes back to sign-in.
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/actions/auth", () => ({ continueFromLink: vi.fn(), finishFromLink: vi.fn() }));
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
