import { visibleLabelIds, ZONE_FILL_OPACITY, ZONE_LABEL_MAX_SPAN_DEG, ZONE_LABEL_MIN_ZOOM, ZONE_LINE_WIDTH, ZONE_TOKEN, zoneLabelElement, zonesKey } from "./zones";
import type { MapZone } from "@/lib/zones/model";

describe("zone helpers", () => {
  it("has the agreed constants", () => {
    expect(ZONE_TOKEN).toEqual({ yard: "--zone-yard", shop: "--zone-shop", restricted: "--zone-restricted" });
    expect(ZONE_FILL_OPACITY).toEqual({ yard: 0.12, shop: 0.12, restricted: 0.18 });
    expect(ZONE_LINE_WIDTH).toBe(1.5);
    expect(ZONE_LABEL_MIN_ZOOM).toBe(9);
    expect(ZONE_LABEL_MAX_SPAN_DEG).toBe(1.5);
  });
  it("makes a label element with token classes only", () => {
    const el = zoneLabelElement({ id: "z1", name: "Main yard", kind: "yard" });
    expect(el.textContent).toBe("Main yard");
    expect(el.getAttribute("data-testid")).toBe("zone-label");
    expect(el.getAttribute("data-zone-id")).toBe("z1");
    expect(el.getAttribute("data-zone-kind")).toBe("yard");
    expect(el.getAttribute("aria-hidden")).toBe("true");
    for (const c of ["pointer-events-none", "bg-raised", "text-text2", "border", "border-zone-yard", "whitespace-nowrap", "rounded"]) expect(el.classList.contains(c)).toBe(true);
    // No z-index (auto): truck markers and cluster badges (z-[1]) paint above the names.
    expect([...el.classList].filter((c) => /^-?z-/.test(c))).toEqual([]);
    expect(zoneLabelElement({ id: "z2", name: "x", kind: "restricted" }).classList.contains("border-zone-restricted")).toBe(true);
  });
  it("zonesKey changes with any of id, kind, name, lat, lng, radiusM and not with a new array of the same content", () => {
    const z: MapZone = { id: "z1", name: "Main yard", kind: "yard", lat: 41, lng: -100, radiusM: 500 };
    const key = zonesKey([z]);
    expect(zonesKey([{ ...z }])).toBe(key);
    for (const change of [{ id: "z2" }, { kind: "shop" }, { name: "Other" }, { lat: 41.1 }, { lng: -100.1 }, { radiusM: 501 }] as Partial<MapZone>[]) {
      expect(zonesKey([{ ...z, ...change }])).not.toBe(key);
    }
  });
});

describe("visibleLabelIds", () => {
  /** A label's box on screen: `w` by `h` pixels from (left, top). */
  const box = (id: string, left: number, top: number, w = 60, h = 14) => ({ id, rect: { left, top, right: left + w, bottom: top + h } });

  it("shows every label that overlaps none shown before it", () => {
    expect(visibleLabelIds([])).toEqual(new Set());
    expect(visibleLabelIds([box("a", 0, 0), box("b", 100, 0), box("c", 0, 50)])).toEqual(new Set(["a", "b", "c"]));
  });

  it("hides a label that overlaps one shown before it: the earlier in the order keeps its place", () => {
    expect(visibleLabelIds([box("a", 0, 0), box("b", 30, 5)])).toEqual(new Set(["a"]));
    expect(visibleLabelIds([box("b", 30, 5), box("a", 0, 0)])).toEqual(new Set(["b"]));
  });

  it("compares only with labels shown: a hidden one hides nothing", () => {
    // b overlaps a and is hidden; c overlaps b only, so it shows.
    expect(visibleLabelIds([box("a", 0, 0), box("b", 50, 0), box("c", 100, 0)])).toEqual(new Set(["a", "c"]));
  });

  it("edges that only touch do not overlap; an empty box (nothing laid out) hides nothing and is not hidden", () => {
    expect(visibleLabelIds([box("a", 0, 0), box("b", 60, 0), box("c", 0, 14)])).toEqual(new Set(["a", "b", "c"]));
    expect(visibleLabelIds([box("e", 10, 5, 0, 0), box("a", 0, 0), box("f", 20, 5, 0, 0)])).toEqual(new Set(["e", "a", "f"]));
  });
});
