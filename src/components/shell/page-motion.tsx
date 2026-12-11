"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useLayoutEffect, useRef } from "react";
import { PAGE_FADE_MS } from "@/components/ui/motion";

/**
 * Fades the page in when another page arrives: the path changed, or the page's tab (`?tab=`). Filters,
 * search, sorting and an opened card keep the page still (the card has its own entrance). The first
 * page of a visit does not fade, and nothing fades when the system asks for reduced motion.
 *
 * Opacity only, on <main> itself and through the Web Animations API: no wrapper in the layout, no
 * style left behind, and the page's box never moves.
 */
export function PageMotion() {
  // useSearchParams suspends where a page is prerendered: the boundary keeps that to this component.
  return (
    <Suspense fallback={null}>
      <Fade />
    </Suspense>
  );
}

function Fade() {
  const page = `${usePathname()}?${useSearchParams().get("tab") ?? ""}`;
  const shown = useRef(page);
  useLayoutEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    const main = document.getElementById("main");
    if (!main || typeof main.animate !== "function") return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    main.animate([{ opacity: 0 }, { opacity: 1 }], { duration: PAGE_FADE_MS, easing: "ease-out" });
  }, [page]);
  return null;
}
