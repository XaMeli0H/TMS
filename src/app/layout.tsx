import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { PwaRuntime, THEME_COLOR_SCRIPT } from "@/components/pwa/pwa-runtime";
import { COOKIE } from "@/lib/auth/cookies";
import { getSessionContext } from "@/lib/auth/session";
import { htmlThemeAttr, parseThemeChoice } from "@/lib/theme/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "TMS",
  // The installed app (docs/mobile.md): the manifest is src/app/manifest.ts; the icons are drawn in public/icons/icon.svg.
  applicationName: "TMS",
  appleWebApp: { capable: true, title: "TMS", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icons/icon.svg?v=1", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png?v=1", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png?v=1", sizes: "180x180", type: "image/png" }],
  },
  formatDetection: { telephone: false, email: false, address: false },
};

/**
 * Phones (docs/mobile.md): the page may draw under the notch and the home indicator (viewport-fit=cover),
 * and the shell keeps its controls inside the safe area. Zoom stays allowed. theme-color is set from the
 * shown theme's --bg by THEME_COLOR_SCRIPT and PwaRuntime, so no colour is written here.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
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
      <body>
        {/* Before the first paint: the status bar takes the page colour of the theme being shown. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_COLOR_SCRIPT }} />
        <PwaRuntime />
        {children}
      </body>
    </html>
  );
}
