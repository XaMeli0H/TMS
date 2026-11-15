"use client";

import { useEffect } from "react";
import { syncThemeCookie } from "@/lib/actions/shell";

/**
 * Rendered only when this browser's theme cookie differs from the profile
 * (changed in another browser). The page is already painted from the profile;
 * this rewrites the cookie so the signed-out pages agree too.
 */
export function ThemeCookieSync() {
  useEffect(() => {
    syncThemeCookie().catch((e: unknown) => console.error("[theme] cookie sync failed", e));
  }, []);
  return null;
}
