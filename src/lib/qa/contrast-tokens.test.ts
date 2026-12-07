// The design tokens in src/app/globals.css: the three copies agree with each other and with the
// approved mockup, and the text pairs the components use reach WCAG AA contrast (4.5:1).
import { readFileSync } from "node:fs";

type Tokens = Record<string, string>;

/** Reads #rgb, #rgba, #rrggbb, #rrggbbaa; throws on anything else or on transparency (contrast would be undefined). */
function rgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-fA-F]+)$/.exec(hex);
  if (!m || ![3, 4, 6, 8].includes(m[1].length)) throw new Error(`cannot read colour ${hex}`);
  const d = m[1].length <= 4 ? [...m[1]].map((c) => c + c).join("") : m[1];
  if (d.length === 8 && d.slice(6).toLowerCase() !== "ff") throw new Error(`transparent colour ${hex}`);
  return [0, 2, 4].map((i) => parseInt(d.slice(i, i + 2), 16)) as [number, number, number];
}
function lum([r, g, b]: [number, number, number]): number {
  const [R, G, B] = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}
function contrastRgb(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const contrast = (a: string, b: string) => contrastRgb(rgb(a), rgb(b));
/** color-mix(in srgb, fg pct%, bg): the colour the pill tones paint. */
function mix(fg: string, pct: number, bg: string): [number, number, number] {
  const [f, b] = [rgb(fg), rgb(bg)];
  return [0, 1, 2].map((i) => Math.round((f[i] * pct) / 100 + (b[i] * (100 - pct)) / 100)) as [number, number, number];
}

function declarations(body: string): Tokens {
  const out: Tokens = {};
  for (const m of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;}]+)/g)) out[m[1]] = m[2].trim();
  return out;
}
function block(source: string, selector: RegExp): Tokens {
  const m = selector.exec(source);
  if (!m) throw new Error(`token block not found: ${selector}`);
  return declarations(m[1]);
}

const css = readFileSync("src/app/globals.css", "utf8");
const mockup = readFileSync("docs/design/approved-shell-loads-live.html", "utf8");
const light = block(css, /:root,\s*\[data-theme="light"\]\s*\{([^}]*)\}/);
const dark = block(css, /\n\[data-theme="dark"\]\s*\{([^}]*)\}/);
const mediaDark = block(css, /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/);
const mockLight = block(mockup, /\.app\[data-theme=light\]\{([^}]*)\}/);
const mockDark = block(mockup, /\.app\[data-theme=dark\]\{([^}]*)\}/);

// Deliberate departures from the approved mockup, each for a recorded reason.
const DEVIATIONS: Record<string, Tokens> = { light: { muted: "#6a6a73" }, dark: {} };
// Tokens the mockup expresses as a component rule instead of a token, added so
// both dark modes (forced and system) get them (Phase 3 Task 8): the mockup's
// `.hos div` is panel/line in light and raised/transparent in dark.
const ADDITIONS: Record<string, Tokens> = {
  // Zone colours (zones feature): the blue, teal and red dot colours of each block.
  // Driver status colours (colleague point 6): the dispatched, loaded and at-delivery dots.
  light: { tile: "var(--panel)", "tile-line": "var(--line)", "zone-yard": "#2563eb", "zone-shop": "#0d9488", "zone-restricted": "#dc2626", "d-violet": "#7c3aed", "d-orange": "#ea580c", "d-pink": "#db2777" },
  dark: { tile: "var(--raised)", "tile-line": "transparent", "zone-yard": "#60a5fa", "zone-shop": "#2dd4bf", "zone-restricted": "#f87171", "d-violet": "#a78bfa", "d-orange": "#fb923c", "d-pink": "#f472b6" },
};

describe("the checker itself (non-vacuity)", () => {
  it("reports the mockup's old light muted as failing and black on white as passing", () => {
    expect(contrast("#8a8a93", "#ffffff")).toBeLessThan(4.5);
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
  });
  it("reads short and long hex forms and refuses what it cannot read", () => {
    expect(rgb("#fff")).toEqual([255, 255, 255]);
    expect(rgb("#ffff")).toEqual([255, 255, 255]);
    expect(rgb("#ffffffff")).toEqual([255, 255, 255]);
    expect(() => rgb("#fffff")).toThrow();
    expect(() => rgb("red")).toThrow();
    expect(() => rgb("#ffffff80")).toThrow();
  });
  it("finds every token in each block", () => {
    for (const t of [light, dark, mediaDark, mockLight, mockDark]) expect(Object.keys(t).length).toBeGreaterThan(25);
  });
});

describe("token sets agree", () => {
  it("the media-query dark block equals the [data-theme=dark] block, value for value", () => {
    expect(mediaDark).toEqual(dark);
  });
  it("light and dark define the same names as the approved mockup", () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys({ ...mockLight, ...ADDITIONS.light }).sort());
    expect(Object.keys(dark).sort()).toEqual(Object.keys({ ...mockDark, ...ADDITIONS.dark }).sort());
  });
  it("values equal the mockup except the recorded deviations", () => {
    expect(light).toEqual({ ...mockLight, ...DEVIATIONS.light, ...ADDITIONS.light });
    expect(dark).toEqual({ ...mockDark, ...DEVIATIONS.dark, ...ADDITIONS.dark });
  });
});

const SURFACES = ["bg", "panel", "raised", "hover", "sel"];
const PAIRS: [fg: string, bgs: string[]][] = [
  ["text", SURFACES],
  ["text2", SURFACES],
  ["muted", SURFACES],
  ["ok", ["bg", "panel", "raised"]],
  ["warn", ["bg", "panel", "raised"]],
  ["bad", ["bg", "panel", "raised"]],
  ["btn-fg", ["btn-bg"]],
  ["pill-fg", ["pill-bg"]],
  ["bad", ["pill-bg"]], // danger button on hover
  ["text2", ["hover"]], // neutral pill
];
const pillTint = Number(/color-mix\(in_srgb,var\(--ok\)_(\d+)%/.exec(readFileSync("src/components/ui/pill.tsx", "utf8"))?.[1]);

for (const [theme, t] of [["light", light], ["dark", dark]] as const) {
  describe(`${theme} theme text contrast >= 4.5`, () => {
    for (const [fg, bgs] of PAIRS) {
      for (const bg of bgs) {
        it(`--${fg} on --${bg}`, () => {
          expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
    it("pill tint percentage is readable from pill.tsx", () => {
      expect(pillTint).toBeGreaterThan(0);
    });
    for (const tone of ["ok", "warn"]) {
      it(`${tone} pill: --${tone} on color-mix(--${tone} ${pillTint}%, --bg)`, () => {
        expect(contrastRgb(rgb(t[tone]), mix(t[tone], pillTint, t.bg))).toBeGreaterThanOrEqual(4.5);
      });
    }
  });
}
