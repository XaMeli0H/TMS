import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import type { LiveLayer } from "@/lib/dispatch/live-model";
import { withParams } from "@/lib/shell/params";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The map bar (the mockup's `.mapbar`): the Loads, Free trucks and All trucks
 * layers as links (`?layer=free`, `?layer=all`), so the choice lives in the
 * URL. No Weather (spec 10а.5).
 */
export function LayerToggle({ layer, searchParams, defaultLayer = "loads" }: { layer: LiveLayer; searchParams: SearchParams; defaultLayer?: LiveLayer }): ReactNode {
  const items = [
    // Without active loads the page opens on All trucks (defaultLiveLayer), so Loads must then be asked for by name.
    { key: "loads", label: "Loads", href: withParams("/live", searchParams, { layer: defaultLayer === "loads" ? null : "loads", truck: null }) },
    { key: "free", label: "Free trucks", href: withParams("/live", searchParams, { layer: "free" }) },
    { key: "all", label: "All trucks", href: withParams("/live", searchParams, { layer: "all" }) },
  ] as const;
  return (
    <nav aria-label="Map layers" className="absolute top-3 left-3.5 z-10 flex gap-1.5">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          scroll={false}
          aria-current={layer === i.key ? "true" : undefined}
          className={cx(
            "rounded-small border border-line bg-raised px-[9px] py-1 text-[12px] shadow-pop no-underline",
            layer === i.key ? "font-semibold text-text" : "text-muted hover:text-text",
          )}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
