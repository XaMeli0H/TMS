// Scanner: colours come only from the tokens in src/app/globals.css.
//
// A hex value, a colour function (rgb, hsl, oklch, ...), a Tailwind palette class (bg-zinc-100,
// text-white, border-t-red-500) or a named CSS colour in a style value (color: "red", fill="tomato")
// in a component breaks the light/dark themes: the token file is the only place that knows both
// values of a colour. `color-mix()` is fine when it mixes tokens only.
//
// Final review D-I3: the palette names are read from the installed Tailwind (theme.css, so a new
// palette such as mauve or olive is covered the day it ships), side and axis utilities count
// (border-t-…, border-x-…), and every text file under src/ is scanned (.svg, .js, .mjs, .css too).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const TOKEN_FILE = "src/app/globals.css";
const TAILWIND_THEME = "node_modules/tailwindcss/theme.css";

/** The palettes Tailwind 3 shipped: the floor, whatever the installed theme says. */
const BASE_PALETTES = ["slate", "gray", "zinc", "neutral", "stone", "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose"];

/** Palette names of the installed Tailwind: every `--color-<name>-<shade>` in its theme. */
function installedPalettes(): string[] {
  if (!existsSync(TAILWIND_THEME)) return [];
  return [...new Set([...readFileSync(TAILWIND_THEME, "utf8").matchAll(/--color-([a-z]+)-\d{2,3}\s*:/g)].map((m) => m[1]))];
}
const PALETTES = [...new Set([...BASE_PALETTES, ...installedPalettes()])];

/** Every Tailwind utility that takes a colour, with the side and axis forms of border. */
const PREFIXES = [
  "bg",
  "text",
  "border(?:-[xytrblse])?",
  "divide",
  "ring(?:-offset)?",
  "inset-ring",
  "outline",
  "fill",
  "stroke",
  "accent",
  "shadow",
  "inset-shadow",
  "drop-shadow",
  "text-shadow",
  "decoration",
  "caret",
  "placeholder",
  "from",
  "via",
  "to",
].join("|");
const PALETTE = new RegExp(`\\b(?:${PREFIXES})-(?:(?:${PALETTES.join("|")})-\\d{2,3}|white|black)\\b`);

/** CSS named colours (CSS Color 4), apart from the keywords that are not a colour of their own. */
const NAMED_COLORS =
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen".split(
    " ",
  );
/** A colour property (CSS, a style object, an SVG or HTML attribute) set to a named colour, quoted or not. */
const COLOR_PROPS =
  "color|background|background-color|backgroundColor|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|border(?:Top|Right|Bottom|Left)?Color|borderColor|outline(?:-color)?|outlineColor|fill|stroke|stop-color|stopColor|flood-color|floodColor|lighting-color|caret-color|caretColor|accent-color|accentColor|text-decoration-color|textDecorationColor|column-rule-color|bgcolor";
const NAMED = new RegExp(`\\b(?:${COLOR_PROPS})\\s*[:=]\\s*\\{?\\s*["'\`]?(?:[^;"'\`{}]*\\s)?(?:${NAMED_COLORS.join("|")})\\b(?![-\\w])`, "i");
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
  return HEX.test(s) || FUNC.test(s) || PALETTE.test(s) || NAMED.test(s) || badColorMix(s);
}

/** Every text file a colour can hide in. */
const SCANNED = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|css|svg|html)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name).split("\\").join("/");
    if (e.isDirectory()) walk(full, out);
    else if (SCANNED.test(e.name) && !/\.test\./.test(e.name) && full !== TOKEN_FILE) out.push(full);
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
    // ── final review D-I3 ──
    ["Tailwind 4 palette mauve", 'className="bg-mauve-500"'],
    ["Tailwind 4 palette olive", 'className="text-olive-700"'],
    ["Tailwind 4 palette taupe", 'className="border-taupe-200"'],
    ["Tailwind 4 palette mist", 'className="ring-mist-300"'],
    ["side border", 'className="border-t-red-500"'],
    ["axis border", 'className="border-x-blue-300"'],
    ["side border white", 'className="border-l-white"'],
    ["logical side border", 'className="border-s-zinc-200"'],
    ["divide", 'className="divide-zinc-200"'],
    ["ring-offset", 'className="ring-offset-white"'],
    ["fill", 'className="fill-sky-500"'],
    ["stroke", 'className="stroke-black"'],
    ["text-shadow", 'className="text-shadow-gray-900"'],
    ["drop-shadow", 'className="drop-shadow-indigo-500/50"'],
    ["inset-ring", 'className="inset-ring-amber-300"'],
    ["opacity modifier", 'className="bg-red-500/20"'],
    ["style object, named colour", 'style={{ color: "red" }}'],
    ["style object, background", "style={{ backgroundColor: 'whitesmoke' }}"],
    ["svg attribute", '<circle fill="tomato" />'],
    ["svg stroke", "<path stroke='black' />"],
    ["css named colour", "a { color: crimson; }"],
    ["css border shorthand", ".x { border: 1px solid gray; }"],
    ["css background", ".x { background: white }"],
    ["upper case", "color: Red;"],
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
    // ── final review D-I3: no false alarms ──
    ["keyword values", 'style={{ color: "inherit", background: "transparent", fill: "none", stroke: "currentColor" }}'],
    ["a variable", "style={{ color: `var(--muted)` }}"],
    ["a word that merely contains a colour", 'const label = "redirect"; const colorScheme = "light dark";'],
    ["a colour word that is not a style value", 'const tone = "red"; const status = { label: "Black ice" };'],
    ["a token class with a palette-like word", 'className="text-bad border-line bg-row-hover"'],
    ["border width utility", 'className="border-t-2 border-x"'],
    ["a variable named like a palette", "const olive = 1; const mist = olive;"],
  ];
  it.each(ok)("allows %s", (_n, sample) => {
    expect(violation(sample)).toBe(false);
  });
});

describe("the palette list (non-vacuity)", () => {
  it("is read from the installed Tailwind and covers the Tailwind 4 palettes", () => {
    expect(installedPalettes()).toEqual(expect.arrayContaining(["zinc", "red"]));
    expect(PALETTES).toEqual(expect.arrayContaining(["mauve", "olive", "mist", "taupe"]));
  });

  it("walks every text extension", () => {
    for (const f of ["a.svg", "a.js", "a.mjs", "a.css", "a.tsx", "a.cjs", "a.html"]) expect(SCANNED.test(f), f).toBe(true);
    expect(SCANNED.test("a.png")).toBe(false);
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
