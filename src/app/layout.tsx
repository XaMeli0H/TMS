import type { Metadata } from "next";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { COOKIE } from "@/lib/auth/cookies";
import { getSessionContext } from "@/lib/auth/session";
import { htmlThemeAttr, parseThemeChoice } from "@/lib/theme/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "TMS",
};

/**
 * The theme is decided here, on the server (spec 5.7): the first paint already
 * has the right colours and no client script picks them. A signed-in user's
 * profile wins over the cookie (another browser may have changed it; the (app)
 * layout then rewrites the cookie); signed out, the cookie decides. No
 * attribute means "system": the CSS follows prefers-color-scheme.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieTheme = parseThemeChoice((await cookies()).get(COOKIE.theme)?.value);
  let profileTheme = null;
  try {
    // Cached per request: the (app) layout and the page reuse this lookup.
    profileTheme = (await getSessionContext())?.profile.theme ?? null;
  } catch (e) {
    unstable_rethrow(e);
    // An outage here must not take every page down; the pages report it themselves.
  }
  return (
    <html lang="en" data-theme={htmlThemeAttr(parseThemeChoice(profileTheme ?? cookieTheme))}>
      <body>{children}</body>
    </html>
  );
}
