"use client";

import { useEffect, useSyncExternalStore } from "react";

// The phone and installed-app runtime (docs/mobile.md), mounted once in the root layout:
// - the visible viewport above the on-screen keyboard as CSS variables on <html> (--vvh, --vvt, --kb),
//   which the phone sheets size themselves with (iOS keeps the layout viewport under the keyboard);
// - <meta name="theme-color"> following the shown theme (the page's own --bg, read from the CSS, so
//   no colour is written here), also after the theme button or the system setting changes it;
// - the browser's install offer (beforeinstallprompt), kept for the Menu's "Install app".

/** The script that sets theme-color before the first paint (the same rule as syncThemeColor, as a string). */
export const THEME_COLOR_SCRIPT = `(function(){try{var m=document.querySelector('meta[name="theme-color"]');if(!m){m=document.createElement("meta");m.name="theme-color";document.head.appendChild(m);}m.content=getComputedStyle(document.body).backgroundColor;}catch(e){}})();`;

function syncThemeColor(): void {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  const color = getComputedStyle(document.body).backgroundColor;
  if (color && meta.content !== color) meta.content = color;
}

function syncViewport(): void {
  const vv = window.visualViewport;
  const root = document.documentElement;
  // Pinch zoom also shrinks the visual viewport: the sheets keep their plain size then.
  if (!vv || vv.scale > 1.01) {
    for (const k of ["--vvh", "--vvt", "--kb"]) root.style.removeProperty(k);
    return;
  }
  root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
  root.style.setProperty("--vvt", `${Math.round(vv.offsetTop)}px`);
  root.style.setProperty("--kb", `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
}

// ── Install offer ────────────────────────────────────────────────────────────

/** Chromium's install event (not in the DOM typings). */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  // Registered when the module loads, so an offer that comes before any component mounts is kept.
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    notify();
  });
}

/** True when the page runs as the installed app (home screen, standalone window). */
export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches);
}

export type InstallState = { kind: "hidden" } | { kind: "prompt"; prompt: () => Promise<void> } | { kind: "manual"; platform: InstallPlatform };
export type InstallPlatform = "ios" | "android" | "desktop";

/** Which instructions fit when the browser has no install offer of its own (text only; the layout never depends on it). */
export function installPlatform(ua: string, touchPoints = 0): InstallPlatform {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

/** The instructions for a platform with no install offer. */
export const INSTALL_STEPS: Record<InstallPlatform, string> = {
  ios: "In Safari, tap Share, then Add to Home Screen.",
  android: "Open the browser menu and choose Install app or Add to Home screen.",
  desktop: "Use the install button in the browser's address bar, or its menu.",
};

let snapshot: InstallState = { kind: "hidden" };
let snapshotKey = "";
function readInstall(): InstallState {
  const standalone = isStandalone() || installed;
  const key = `${standalone}|${deferred ? 1 : 0}`;
  if (key === snapshotKey) return snapshot;
  snapshotKey = key;
  if (standalone) snapshot = { kind: "hidden" };
  else if (deferred) {
    const event = deferred;
    snapshot = {
      kind: "prompt",
      prompt: async () => {
        await event.prompt();
        const choice = await event.userChoice.catch(() => null);
        // An offer can be used once; an accepted one also ends with appinstalled.
        deferred = null;
        if (choice?.outcome === "accepted") installed = true;
        notify();
      },
    };
  } else snapshot = { kind: "manual", platform: installPlatform(navigator.userAgent, navigator.maxTouchPoints) };
  return snapshot;
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const SERVER: InstallState = { kind: "hidden" };

/** What the Menu's "Install app" can do here; hidden on the server and in the installed app. */
export function useInstall(): InstallState {
  return useSyncExternalStore(subscribe, readInstall, () => SERVER);
}

// ── Runtime ──────────────────────────────────────────────────────────────────

/** Mounted once (root layout); renders nothing. */
export function PwaRuntime() {
  useEffect(() => {
    syncThemeColor();
    syncViewport();
    const observer = new MutationObserver(syncThemeColor);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    media?.addEventListener("change", syncThemeColor);
    const vv = window.visualViewport;
    let frame = 0;
    const onViewport = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(syncViewport);
    };
    vv?.addEventListener("resize", onViewport);
    vv?.addEventListener("scroll", onViewport);
    return () => {
      observer.disconnect();
      media?.removeEventListener("change", syncThemeColor);
      vv?.removeEventListener("resize", onViewport);
      vv?.removeEventListener("scroll", onViewport);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
