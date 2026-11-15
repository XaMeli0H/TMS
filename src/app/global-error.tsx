"use client";

import { useEffect } from "react";
import { ErrorView } from "@/components/shell/error-view";
import { COOKIE } from "@/lib/auth/cookies";
import { htmlThemeAttr, parseThemeChoice } from "@/lib/theme/theme";
import "./globals.css";

/** The root layout itself failed: this replaces the whole document. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  // The root layout that sets data-theme did not render; take the choice from the cookie.
  useEffect(() => {
    const raw = document.cookie.split("; ").find((c) => c.startsWith(`${COOKIE.theme}=`))?.split("=")[1];
    const attr = htmlThemeAttr(parseThemeChoice(raw));
    if (attr) document.documentElement.dataset.theme = attr;
  }, []);
  return (
    <html lang="en">
      <body>
        <title>Something went wrong · TMS</title>
        <ErrorView error={error} retry={retry} />
      </body>
    </html>
  );
}
