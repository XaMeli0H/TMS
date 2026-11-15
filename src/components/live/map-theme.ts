// The map's light or dark look, shared by both live maps (MapLibre and Apple
// Maps): html[data-theme] when forced, else the system preference; and the
// theme tokens read at runtime for the colours a map library draws itself.
import type { MapTheme } from "@/lib/dispatch/map-style";

export function currentTheme(): MapTheme {
  const forced = document.documentElement.getAttribute("data-theme");
  if (forced === "dark" || forced === "light") return forced;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** A theme token's current value (`--route`, `--map-land`), or "" when unset. */
export const themeToken = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Calls `cb` whenever html[data-theme] or the system preference changes; returns the unsubscribe. */
export function onThemeChange(cb: () => void): () => void {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  mq?.addEventListener("change", cb);
  return () => {
    mo.disconnect();
    mq?.removeEventListener("change", cb);
  };
}
