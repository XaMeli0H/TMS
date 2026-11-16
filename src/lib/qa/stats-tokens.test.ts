// Stats charts (Phase 6b): the series tokens in src/app/globals.css are set in
// all three theme blocks (light, forced dark, system dark, the two darks equal)
// and each series reaches 3:1 against the page (WCAG 1.4.11, graphical objects).
import { readFileSync } from "node:fs";

const css = readFileSync("src/app/globals.css", "utf8");
const stats = css.slice(css.indexOf("/* ── Stats charts (Phase 6b)"));
const NAMES = ["series-1", "series-2", "series-3", "series-4", "series-5", "series-6", "series-other"];

function tokens(body: string): Record<string, string> {
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;}]+)/g)].map((m) => [m[1], m[2].trim()]));
}
function block(source: string, selector: RegExp): Record<string, string> {
  const m = selector.exec(source);
  if (!m) throw new Error(`block not found: ${selector}`);
  return tokens(m[1]);
}
function lum(hex: string): number {
  const d = hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(d.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const page = { light: block(css, /:root,\s*\[data-theme="light"\]\s*\{([^}]*)\}/).bg, dark: block(css, /\n\[data-theme="dark"\]\s*\{([^}]*)\}/).bg };
const light = block(stats, /:root,\s*\[data-theme="light"\]\s*\{([^}]*)\}/);
const dark = block(stats, /\n\[data-theme="dark"\]\s*\{([^}]*)\}/);
const mediaDark = block(stats, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/);

describe("stats series tokens", () => {
  it("every series is set in each theme block, the two darks equal", () => {
    for (const t of [light, dark, mediaDark]) expect(Object.keys(t).sort()).toEqual([...NAMES].sort());
    expect(mediaDark).toEqual(dark);
    for (const n of NAMES) expect(stats).toContain(`--color-${n}: var(--${n});`);
  });
  it("each series reaches 3:1 against the page in its theme", () => {
    expect(page.light).toBe("#fff");
    const white = "#ffffff";
    for (const n of NAMES) {
      expect(contrast(light[n], white), `light ${n}`).toBeGreaterThanOrEqual(3);
      expect(contrast(dark[n], page.dark), `dark ${n}`).toBeGreaterThanOrEqual(3);
    }
  });
  it("no two series of a theme share a colour", () => {
    for (const t of [light, dark]) expect(new Set(NAMES.map((n) => t[n].toLowerCase())).size).toBe(NAMES.length);
  });
});

describe("last week's tints (QA MON-10)", () => {
  it("each series has a tint: the series mixed with the theme's page colour, mapped for Tailwind", () => {
    for (const n of NAMES) {
      expect(stats).toContain(`--${n}-tint:color-mix(in srgb, var(--${n}) 45%, var(--bg));`);
      expect(stats).toContain(`--color-${n}-tint: var(--${n}-tint);`);
    }
  });
});
