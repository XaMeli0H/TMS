// Scanner: maplibre-gl (a large browser-only library) is imported by one file,
// src/components/live/live-map.tsx (global constraints). Every other screen
// stays free of it, and the map can be swapped in one place (spec 11).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = "src/components/live/live-map.tsx";

/** Import specifiers of a source text: static, dynamic, re-export and require. */
function specifiers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g)) out.push(m[1]);
  return out;
}

const isMaplibre = (spec: string) => spec === "maplibre-gl" || spec.startsWith("maplibre-gl/");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

describe("maplibre-gl scope", () => {
  it("the pattern finds static, dynamic and CSS imports (non-vacuity)", () => {
    expect(specifiers('import { Map } from "maplibre-gl";').filter(isMaplibre)).toHaveLength(1);
    expect(specifiers('const lib = await import("maplibre-gl");').filter(isMaplibre)).toHaveLength(1);
    expect(specifiers('import "maplibre-gl/dist/maplibre-gl.css";').filter(isMaplibre)).toHaveLength(1);
    expect(specifiers('import { x } from "maplibre-glx";').filter(isMaplibre)).toHaveLength(0);
  });

  it("imports maplibre-gl only from src/components/live/live-map.tsx", () => {
    const offenders = walk("src").filter((f) => f !== ALLOWED && specifiers(readFileSync(f, "utf8")).some(isMaplibre));
    expect(offenders).toEqual([]);
    expect(specifiers(readFileSync(ALLOWED, "utf8")).some(isMaplibre)).toBe(true);
  });
});
