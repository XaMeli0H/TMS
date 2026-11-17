"use client";

import { unstable_rethrow } from "next/navigation";
import { useSyncExternalStore, useTransition } from "react";
import { Icon } from "@/components/ui/icon";
import { errorCode } from "@/lib/actions/action-error";
import { setTheme } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import type { ThemeChoice } from "@/lib/theme/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribe(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const media = typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null;
  media?.addEventListener("change", notify);
  return () => {
    observer.disconnect();
    media?.removeEventListener("change", notify);
  };
}

/** What the page shows right now: the explicit data-theme, else the system preference. */
function shownNow(): "light" | "dark" {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "light" || attr === "dark") return attr;
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/**
 * One icon button: a sun when the page is dark, a moon when it is light. A press
 * sets data-theme on <html> at once, then saves the explicit opposite; a failed
 * save puts the old attribute back. The profile page's three-way choice reads the
 * same saved value after a refresh.
 */
export function ThemeToggle({
  theme,
  onError,
  variant = "icon",
  className,
}: {
  theme?: ThemeChoice;
  onError: (message: string | null) => void;
  /** "row": a full-width row with a label (the phone Menu); "icon": the sidebar's button. */
  variant?: "icon" | "row";
  className?: string;
}) {
  const shown = useSyncExternalStore(subscribe, shownNow, () => (theme === "dark" ? "dark" : "light"));
  const [, start] = useTransition();
  const dark = shown === "dark";
  const label = dark ? "Switch to light theme" : "Switch to dark theme";

  const press = () => {
    const root = document.documentElement;
    const next: "light" | "dark" = dark ? "light" : "dark";
    const previous = root.getAttribute("data-theme");
    onError(null);
    root.setAttribute("data-theme", next);
    start(async () => {
      try {
        await setTheme(next);
      } catch (e) {
        unstable_rethrow(e);
        if (previous === null) root.removeAttribute("data-theme");
        else root.setAttribute("data-theme", previous);
        onError(errorMessage(errorCode(e)));
      }
    });
  };

  if (variant === "row") {
    // The phone Menu's row (docs/mobile.md): the same switch, spelled out.
    return (
      <button type="button" onClick={press} className={className ?? ""}>
        <Icon name={dark ? "sun" : "moon"} />
        <span className="min-w-0 flex-1 text-left">{dark ? "Light theme" : "Dark theme"}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={press}
      aria-label={label}
      title={label}
      className="inline-flex flex-none rounded-small border-0 bg-transparent p-1 text-muted hover:bg-hover hover:text-text group-data-[nav=rail]/nav:py-[7px]"
    >
      <Icon name={dark ? "sun" : "moon"} />
    </button>
  );
}
