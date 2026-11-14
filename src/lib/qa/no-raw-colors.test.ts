// Scanner: colours come only from the tokens in src/app/globals.css.
//
// A hex value, a colour function (rgb, hsl, oklch, ...) or a Tailwind palette class (bg-zinc-100,
// text-white) in a component breaks the light/dark themes: the token file is the only place that
// knows both values of a colour. `color-mix()` is fine when it mixes tokens only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const TOKEN_FILE = "src/app/globals.css";

const PREFIXES = "bg|text|border|ring|ring-offset|fill|stroke|accent|outline|divide|shadow|decoration|caret|placeholder|from|via|to";
const PALETTE = new RegExp(
  `\\b(?:${PREFIXES})-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}|white|black)\\b`,
);
// `#` not preceded by a word character or `&` (HTML entities such as &#39;).
const HEX = /(?<![&\w])#[0-9a-fA-F]{3,8}\b/;
const FUNC = /\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(/;

/** URL-ish attribute values and absolute URLs can hold `#fragment`s that merely look like hex. */
function withoutUrls(src: string): string {
  return src
    .replace(/\b(?:href|src|action|formAction|cite|poster|xlinkHref)\s*=\s*(?:"[^"]*"|'[^']*'|\{[^}]*\})/g, "")
    .replace(/\bhttps?:\/\/\S*/g, "");
}

/** Colour arguments of every color-mix(...) must be var(--token), transparent or currentColor. */
function badColorMix(src: string): boolean {
  let from = 0;
  for (;;) {
    const at = src.indexOf("color-mix(", from);
    if (at < 0) return false;
    let depth = 0;
    let end = at + "color-mix".length;
    for (; end < src.length; end++) {
      if (src[end] === "(") depth++;
      else if (src[end] === ")" && --depth === 0) break;
    }
    const args = src
      .slice(at + "color-mix(".length, end)
      .replace(/_/g, " ")
      .replace(/var\(--[a-z0-9-]+\)/gi, "")
      .replace(/\b(?:transparent|currentColor|in|srgb|srgb-linear|oklab|oklch|lab|lch|hsl|hwb|display-p3|longer|shorter|hue)\b/gi, "")
      .replace(/[\s_,%.\d]/g, "");
    if (args !== "") return true;
    from = end;
  }
}

function violation(src: string): boolean {
  const s = withoutUrls(src);
  return HEX.test(s) || FUNC.test(s) || PALETTE.test(s) || badColorMix(s);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|css)$/.test(e.name) && !/\.test\./.test(e.name) && full !== TOKEN_FILE) out.push(full);
  }
  return out;
}

describe("the patterns themselves (non-vacuity)", () => {
  const bad: [string, string][] = [
    ["hex", 'const c = "#fff";'],
    ["hex in css", "color: #18181b"],
    ["8-digit hex", "color: #18181bcc"],
    ["rgb()", "background: rgb(0 0 0 / .5)"],
    ["rgba()", "fill: rgba(0,0,0,.1)"],
    ["hsl()", "hsl(10 20% 30%)"],
    ["hwb()", "hwb(10 20% 30%)"],
    ["lab()", "lab(50% 40 59)"],
    ["lch()", "lch(50% 40 59)"],
    ["oklab()", "oklab(50% 0.1 0.1)"],
    ["oklch()", "oklch(60% 0.2 30)"],
    ["color()", "color(display-p3 1 0 0)"],
    ["palette bg", 'className="bg-zinc-100"'],
    ["palette text", 'className="text-red-500"'],
    ["palette border", 'className="border-blue-600"'],
    ["white", 'className="bg-white"'],
    ["black", 'className="text-black"'],
    ["accent", 'className="accent-green-600"'],
    ["outline", 'className="outline-orange-300"'],
    ["divide", 'className="divide-red-500"'],
    ["shadow", 'className="shadow-slate-900"'],
    ["decoration", 'className="decoration-pink-300"'],
    ["caret", 'className="caret-lime-400"'],
    ["from", 'className="from-blue-500"'],
    ["via", 'className="via-teal-300"'],
    ["to", 'className="to-teal-200"'],
    ["variant-prefixed", 'className="hover:bg-red-600 dark:text-white"'],
    ["color-mix with a raw colour", "color-mix(in srgb, #fff 10%, var(--bg))"],
    ["color-mix with a palette-free keyword", "color-mix(in srgb, red 10%, var(--bg))"],
    ["tailwind color-mix with a raw colour", 'className="bg-[color-mix(in_srgb,rgb(0_0_0)_7%,var(--bg))]"'],
  ];
  it.each(bad)("flags %s", (_n, sample) => {
    expect(violation(sample)).toBe(true);
  });

  const ok: [string, string][] = [
    ["svg attributes", '<path stroke="currentColor" fill="none" />'],
    ["keywords", "background: transparent; color: inherit; border-color: currentColor"],
    ["token classes", 'className="bg-panel text-muted border-line ring-selbar shadow-pop outline-selbar accent-[var(--btn-bg)]"'],
    ["href fragment", '<a href="#top">'],
    ["href fragment that looks like hex", '<a href="#add">'],
    ["href with path and fragment", '<a href="/loads#bad">'],
    ["href as expression", "<a href={`#${id}`}>"],
    ["absolute URL fragment", "see https://example.com/page#abc"],
    ["html entity", "it&#39;s"],
    ["color-mix of tokens", 'className="bg-[color-mix(in_srgb,var(--ok)_7%,var(--bg))]"'],
    ["color-mix with transparent", "color-mix(in srgb, var(--a) 10%, transparent)"],
    ["color-mix with currentColor", "color-mix(in oklab, currentColor 20%, var(--bg))"],
  ];
  it.each(ok)("allows %s", (_n, sample) => {
    expect(violation(sample)).toBe(false);
  });
});

describe("colours only through tokens", () => {
  it("has no raw colours outside the token file", () => {
    const files = walk("src");
    expect(files.length).toBeGreaterThan(5);
    const bad = files.filter((f) => violation(readFileSync(f, "utf8")));
    expect(bad, "Use a token from src/app/globals.css (bg-panel, text-muted, border-line, ...).").toEqual([]);
  });
});
