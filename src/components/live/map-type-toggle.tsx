import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/components/ui/cx";
import type { MapType } from "./map-choice";

/**
 * "Map type" on the Apple map only (the one renderer with imagery): Map or
 * Satellite, as links (`?map=satellite`), so the choice lives in the URL like
 * the layer and survives the minute refresh. Placed under the layer bar, clear
 * of it and of MapKit's own controls.
 */
export function MapTypeToggle({ mapType, hrefFor }: { mapType: MapType; hrefFor: Record<MapType, string> }): ReactNode {
  const items = [
    { key: "standard", label: "Map" },
    { key: "satellite", label: "Satellite" },
  ] as const;
  return (
    <nav aria-label="Map type" data-testid="map-type" className="absolute top-[46px] left-3.5 z-10 flex overflow-hidden rounded-small border border-line bg-raised shadow-pop max-md:top-[64px] max-md:left-3">
      {items.map((i) => (
        <Link
          key={i.key}
          href={hrefFor[i.key]}
          scroll={false}
          replace
          aria-current={mapType === i.key ? "true" : undefined}
          className={cx("px-[9px] py-1 text-[12px] no-underline max-md:flex max-md:min-h-11 max-md:items-center max-md:px-3 max-md:text-[14px]", mapType === i.key ? "bg-sel font-semibold text-text" : "text-muted hover:text-text")}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
