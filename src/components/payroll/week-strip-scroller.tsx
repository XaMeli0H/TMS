"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { PHONE_QUERY } from "@/components/ui/phone-sheet";

/**
 * The week strip's scrolling row (Payroll). On a phone the chosen week (the link with
 * `aria-current="page"`) is scrolled to the middle of the row when the page opens or the week
 * changes, and the cards snap; from 768px up nothing moves (the strip stays as it was).
 */
export function WeekStripScroller({ week, className, children }: { week: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row || typeof window.matchMedia !== "function" || !window.matchMedia(PHONE_QUERY).matches) return;
    const on = row.querySelector<HTMLElement>('[aria-current="page"]');
    if (!on) return;
    // Only the row scrolls (scrollIntoView would move the page too).
    row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [week]);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
