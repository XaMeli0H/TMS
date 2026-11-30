// Browser-safe helpers for drawing zones on a live map (no maplibre import, no
// React): the token behind each kind, the draw constants, the name label and
// which names may show where they would overlap.
import type { MapZone, ZoneKind } from "@/lib/zones/model";

export const ZONE_TOKEN: Record<ZoneKind, "--zone-yard" | "--zone-shop" | "--zone-restricted"> = {
  yard: "--zone-yard",
  shop: "--zone-shop",
  restricted: "--zone-restricted",
};

export const ZONE_FILL_OPACITY: Record<ZoneKind, number> = { yard: 0.12, shop: 0.12, restricted: 0.18 };
export const ZONE_LINE_WIDTH = 1.5;
/** Names show from this MapLibre zoom on. */
export const ZONE_LABEL_MIN_ZOOM = 9;
/** The same threshold for Apple Maps: a latitude span of about 1.5 degrees is zoom 9. */
export const ZONE_LABEL_MAX_SPAN_DEG = 1.5;

// Full class names, literally, so Tailwind finds them.
const BORDER: Record<ZoneKind, string> = {
  yard: "border-zone-yard",
  shop: "border-zone-shop",
  restricted: "border-zone-restricted",
};

/** The zone's name as a small non-interactive pill on the map. */
export function zoneLabelElement(z: Pick<MapZone, "id" | "name" | "kind">): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("data-testid", "zone-label");
  el.setAttribute("data-zone-id", z.id);
  el.setAttribute("data-zone-kind", z.kind);
  el.setAttribute("aria-hidden", "true");
  el.className = `pointer-events-none whitespace-nowrap rounded border bg-raised px-1.5 py-0.5 text-[11px] leading-none text-text2 ${BORDER[z.kind]}`;
  el.textContent = z.name;
  return el;
}

/** The same zones give the same signature, so a refresh with equal content changes nothing. */
export const zonesKey = (zones: readonly MapZone[]): string => JSON.stringify(zones.map((z) => [z.id, z.kind, z.name, z.lat, z.lng, z.radiusM]));

/** A box on screen, as getBoundingClientRect gives it. */
type Rect = { left: number; top: number; right: number; bottom: number };
const isEmpty = (r: Rect) => r.right <= r.left || r.bottom <= r.top;
const overlaps = (a: Rect, b: Rect) => !isEmpty(a) && !isEmpty(b) && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The names that may show, from `boxes` in priority order (the MapLibre map's labels in the
 * compareZones order): a name whose box overlaps one already shown is hidden. Boxes that only
 * touch do not overlap; an empty box (nothing laid out) hides nothing and is not hidden.
 */
export function visibleLabelIds(boxes: readonly { id: string; rect: Rect }[]): Set<string> {
  const shown: Rect[] = [];
  const ids = new Set<string>();
  for (const b of boxes) {
    if (shown.some((r) => overlaps(r, b.rect))) continue;
    shown.push(b.rect);
    ids.add(b.id);
  }
  return ids;
}
