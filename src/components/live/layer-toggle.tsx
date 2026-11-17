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
 *
 * One compact segmented control on one line (QA ops, OPS-5): it never wraps,
 * stops short of the map's attribution button in the top right corner, and
 * on a narrow map (the card open at 1024 or 1280: the map's own container
 * query) the two long labels shorten to "Free" and "All" while their names
 * stay whole for assistive technology. Should it still not fit, it scrolls
 * sideways rather than wrap.
 */
export function LayerToggle({ layer, searchParams, defaultLayer = "loads" }: { layer: LiveLayer; searchParams: SearchParams; defaultLayer?: LiveLayer }): ReactNode {
  const items = [
    // Without active loads the page opens on All trucks (defaultLiveLayer), so Loads must then be asked for by name.
    { key: "loads", label: "Loads", short: null, href: withParams("/live", searchParams, { layer: defaultLayer === "loads" ? null : "loads", truck: null }) },
    { key: "free", label: "Free trucks", short: "Free", href: withParams("/live", searchParams, { layer: "free" }) },
    { key: "all", label: "All trucks", short: "All", href: withParams("/live", searchParams, { layer: "all" }) },
  ] as const;
  return (
    <nav aria-label="Map layers" data-map-layers className="pointer-events-none absolute top-3 right-[46px] left-3.5 z-10 flex max-md:right-14 max-md:left-3">
      <div className="pointer-events-auto flex max-w-full overflow-x-auto whitespace-nowrap rounded-small border border-line bg-raised shadow-pop [scrollbar-width:none]">
        {items.map((i, k) => (
          <Link
            key={i.key}
            href={i.href}
            scroll={false}
            aria-label={i.short ? i.label : undefined}
            aria-current={layer === i.key ? "true" : undefined}
            className={cx(
              "shrink-0 px-[9px] py-1 text-[12px] no-underline md:@max-[520px]:px-1.5 max-md:flex max-md:min-h-11 max-md:items-center max-md:px-3 max-md:text-[14px]",
              k > 0 && "border-l border-line",
              layer === i.key ? "bg-sel font-semibold text-text" : "text-muted hover:text-text",
            )}
          >
            {i.short ? (
              <>
                <span className="md:@max-[520px]:hidden">{i.label}</span>
                <span aria-hidden="true" className="hidden md:@max-[520px]:inline">
                  {i.short}
                </span>
              </>
            ) : (
              i.label
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}
