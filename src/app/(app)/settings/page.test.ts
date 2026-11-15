// p5: /settings is not a bare 404 but the first settings page the person may open.
const redirect = vi.fn((href: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${href};307;` });
});
const requireSession = vi.fn(async () => ({ organization: null }));
vi.mock("next/navigation", () => ({ redirect: (h: string) => redirect(h) }));
vi.mock("@/lib/auth/guards", () => ({ requireSession: () => requireSession() }));

import SettingsPage from "./page";
import { SETTINGS_SECTIONS } from "./sections";

describe("/settings", () => {
  it("checks the session first, then goes to Profile, which everyone may open", async () => {
    await expect(SettingsPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(requireSession).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith("/settings/profile");
  });

  it("Profile is the first section and needs no admin rights", () => {
    expect(SETTINGS_SECTIONS[0]).toMatchObject({ href: "/settings/profile", admin: false });
  });
});
