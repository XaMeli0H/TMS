"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Escape leaves the Planner's assigning state (the banner's Cancel, as a
 * keystroke). Not while a dialog is open or a key press was already taken
 * (a picker closing its list): Escape is theirs then.
 */
export function AssigningEscape({ cancelHref }: { cancelHref: string }): null {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector("dialog[open]")) return;
      router.replace(cancelHref, { scroll: false });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router, cancelHref]);
  return null;
}
