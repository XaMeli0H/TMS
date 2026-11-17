"use client";

import { useEffect, useRef } from "react";

/**
 * Inside a Tabs strip: brings the current tab into view when the strip scrolls sideways (a phone,
 * docs/mobile.md), so "Cancelled" is not chosen off-screen. Renders a hidden marker only.
 */
export function TabsScroll({ active }: { active: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const strip = ref.current?.parentElement;
    const tab = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return;
    const left = tab.offsetLeft - strip.offsetLeft;
    if (left < strip.scrollLeft || left + tab.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = Math.max(0, left - 16);
  }, [active]);
  return <span ref={ref} hidden />;
}
