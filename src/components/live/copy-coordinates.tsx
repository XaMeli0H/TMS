"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";

/** How long "Copied" stays on the button. */
const SAID_MS = 2000;

/**
 * The unit card's Copy coordinates: puts `text` ("41.8781, -87.6298") on the
 * clipboard and says so on the button for two seconds; where the browser
 * refuses, it says "Copy not allowed" (the coordinates are printed next to
 * it either way).
 */
export function CopyCoordinates({ text }: { text: string }): ReactNode {
  const [said, setSaid] = useState<"copied" | "refused" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    setSaid(ok ? "copied" : "refused");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(null), SAID_MS);
  };

  return (
    <button type="button" onClick={copy} className={buttonClass("secondary", "sm")}>
      <span aria-live="polite">{said === "copied" ? "Copied" : said === "refused" ? "Copy not allowed" : "Copy coordinates"}</span>
    </button>
  );
}
