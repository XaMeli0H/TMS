// Stream R (R-6): no layer of the base style asks for an image its sprite does not have
// ("Image "circle-11" could not be loaded" in the console on /live, dark theme).
import { withoutMissingIcons } from "./map-style";

const style = (layers: object[]) => ({ version: 8, sources: {}, layers });

describe("withoutMissingIcons", () => {
  it("removes a request for circle-11 (a literal or inside an expression); a label keeps its text, an icon-only layer goes", () => {
    const next = style([
      { id: "bg", type: "background", paint: { "background-color": "black" } },
      { id: "place_city", type: "symbol", source: "openmaptiles", "source-layer": "place", layout: { "icon-image": "circle-11", "text-field": "{name}", "icon-size": 0.4 } },
      { id: "capital", type: "symbol", source: "openmaptiles", "source-layer": "place", layout: { "icon-image": ["case", ["==", ["get", "capital"], 2], "circle-11", ""] } },
      { id: "poi", type: "symbol", source: "openmaptiles", "source-layer": "poi", layout: { "icon-image": "{class}_11", "text-field": "{name}" } },
    ]);
    const out = withoutMissingIcons(undefined, next);
    expect(out.layers.map((l) => (l as { id: string }).id)).toEqual(["bg", "place_city", "poi"]);
    const city = out.layers[1] as { layout: Record<string, unknown> };
    expect(city.layout).toEqual({ "text-field": "{name}" });
    expect(JSON.stringify(out)).not.toContain("circle-11");
    // Other icons are left alone.
    expect((out.layers[2] as { layout: Record<string, unknown> }).layout["icon-image"]).toBe("{class}_11");
    // The input is not changed.
    expect(JSON.stringify(next)).toContain("circle-11");
  });

  it("a style without such a layer comes back as it was", () => {
    const next = style([{ id: "bg", type: "background" }]);
    expect(withoutMissingIcons(undefined, next)).toEqual(next);
  });
});
