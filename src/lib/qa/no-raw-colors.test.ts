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
//
// Fix round 1, ruling 4: arbitrary named colours (`text-[tomato]`) and named colours in shadow
// values are caught, and a colour NAME counts only where a colour can be set: a declaration in a
// .css file, a style-object entry with a quoted value, a colour attribute (fill, stroke, color, …)
// or an inline style attribute. Interface copy ("Trailer color: red", label="Color: Black") is not
// a finding.
// What it cannot see: a colour assembled at run time (`"r" + "ed"`, a variable passed to style),
// a named colour in an unquoted style value built from a variable, and a style object whose
// colour key is not at the start of an entry.
// Fix round 2: CSS text inside other files is read as CSS again — the body of a <style> block
// (also a template inside <style>{`…`}</style>), a css`…` template and a cssText value — and an
// unquoted HTML colour attribute (<font color=red>) and a named colour in a branch of a style
// value (`cond ? "red" : …`, `c ?? "red"`, `c || "red"`) count. Not seen: CSS in a template with
// another tag (styled.div`…`) or in a plain string passed elsewhere (setAttribute("style", …)). Hex, colour functions and palette classes are matched
// anywhere in the text, so they can still flag copy that contains, for example, "#fff".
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
/** The names, as a regex source; the bare list is NAME_LIST (for the arbitrary-value rule). */
const NAME_LIST = `(?:${NAMED_COLORS.join("|")})`;
const NAMES = `${NAME_LIST}\\b(?![-\\w])`;

/** A Tailwind arbitrary value that is a named colour: `text-[tomato]`, `bg-[red]` (fix round 1, ruling 4). */
const ARBITRARY_NAMED = new RegExp(`\\b(?:${PREFIXES})-\\[${NAME_LIST}\\]`, "i");

// Fix round 1, ruling 4: a colour name counts only where a colour can be set, so interface copy
// ("Trailer color: red", label="Color: Black", <p>Background: white…</p>) is never flagged.
/** CSS properties that take a colour (shadows included). */
const CSS_PROPS =
  "color|background|background-color|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|fill|stroke|stop-color|flood-color|lighting-color|caret-color|accent-color|text-decoration(?:-color)?|column-rule(?:-color)?|box-shadow|text-shadow";
/** The same in a style object (camelCase, or kebab-case as a quoted key). */
const OBJECT_PROPS = `${CSS_PROPS}|backgroundColor|border(?:Top|Right|Bottom|Left|Block|Inline)?(?:Color)?|outlineColor|stopColor|floodColor|caretColor|accentColor|textDecoration(?:Color)?|boxShadow|textShadow`;
/** SVG and HTML attributes that take a colour. */
const ATTR_PROPS = "fill|stroke|color|stop-color|stopColor|flood-color|floodColor|lighting-color|bgcolor";

/** CSS files: a declaration (after `{`, `;` or at a line start) whose value names a colour. Comments are removed first. */
const NAMED_CSS = new RegExp(`(?:^|[{;])\\s*(?:${CSS_PROPS})\\s*:[^;{}]*?\\b${NAMES}`, "im");
/**
 * Code: a style-object entry (after `{`, `,`, `;`, `(` or at a line start) whose value has a quoted
 * string naming a colour: directly, or as a branch of `?:` or after `??` / `||` (fix round 2, item 2;
 * the value may not cross a `,`, `;`, a brace or a line end).
 */
const NAMED_OBJECT = new RegExp(`(?:^|[{,;(])\\s*["']?(?:${OBJECT_PROPS})["']?\\s*:[^,;{}\\n]*?["'\`](?:[^"'\`]*\\s)?${NAMES}`, "im");
/** Code, SVG and HTML: a colour attribute set to a named colour (`fill="tomato"`, `stroke={"black"}`). */
const NAMED_ATTR = new RegExp(`(?<![-\\w])(?:${ATTR_PROPS})\\s*=\\s*\\{?\\s*["'\`](?:[^"'\`]*\\s)?${NAMES}`, "i");
/** An unquoted HTML colour attribute: `<font color=red>` (fix round 2, item 1). No space around `=`, so `const color = red` is not one. */
const NAMED_ATTR_UNQUOTED = new RegExp(`(?<![-\\w.])(?:${ATTR_PROPS})=${NAMES}`, "i");
/** An inline style attribute string: `style="color: red"`. */
const NAMED_STYLE_ATTR = new RegExp(`\\bstyle\\s*=\\s*["'](?:[^"']*[;\\s])?(?:${CSS_PROPS})\\s*:[^;"']*?\\b${NAMES}`, "i");

/** CSS declarations read as CSS (comments removed). */
const cssNamed = (css: string) => NAMED_CSS.test(css.replace(/\/\*[\s\S]*?\*\//g, " "));

/**
 * CSS text inside a non-CSS file (fix round 2, item 1): the body of a `<style>…</style>` block
 * (in .tsx that includes a template literal inside `<style>{`…`}</style>`), a `css`-tagged
 * template, and a string, template or object value given to `cssText`.
 */
function embeddedCss(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) out.push(m[1]);
  for (const m of s.matchAll(/\bcss\s*`([^`]*)`/g)) out.push(m[1]);
  for (const m of s.matchAll(/\bcssText["']?\s*(?:\+?=|:)\s*(["'`])((?:(?!\1)[\s\S])*)\1/g)) out.push(m[2]);
  return out;
}

function namedColour(s: string, file: string): boolean {
  if (/\.css$/.test(file)) return cssNamed(s);
  if (embeddedCss(s).some(cssNamed)) return true;
  return NAMED_OBJECT.test(s) || NAMED_ATTR.test(s) || NAMED_ATTR_UNQUOTED.test(s) || NAMED_STYLE_ATTR.test(s);
}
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

/** `file` decides how named colours are read (CSS declarations, or style objects and attributes); fixtures default to a .tsx file. */
function violation(src: string, file = "x.tsx"): boolean {
  const s = withoutUrls(src);
  return HEX.test(s) || FUNC.test(s) || PALETTE.test(s) || ARBITRARY_NAMED.test(s) || namedColour(s, file) || badColorMix(s);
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
  const bad: [string, string, string?][] = [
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
    ["css named colour", "a { color: crimson; }", "x.css"],
    ["css border shorthand", ".x { border: 1px solid gray; }", "x.css"],
    ["css background", ".x { background: white }", "x.css"],
    ["upper case", "a {\n  color: Red;\n}", "x.css"],
    // ── fix round 1, ruling 4 ──
    ["arbitrary named colour", 'className="text-[tomato]"'],
    ["arbitrary named background", 'className="hover:bg-[red]"'],
    ["arbitrary named border side", 'className="border-t-[black]"'],
    ["shadow in a style object", 'style={{ boxShadow: "0 0 2px black" }}'],
    ["text shadow in a style object", "style={{ textShadow: '1px 1px red' }}"],
    ["shadow in css", ".x { box-shadow: 0 1px 3px black; }", "x.css"],
    ["text shadow in css", ".x {\n  text-shadow: 0 0 1px navy;\n}", "x.css"],
    ["a second property of a style object", 'style={{ fontSize: 12, color: "red" }}'],
    ["an svg file's attribute", '<svg><rect fill="red" /></svg>', "x.svg"],
    ["an inline style attribute", '<div style="color: red"></div>', "x.html"],
    // ── fix round 2, item 1: CSS text inside a non-CSS file ──
    ["a style block in a tsx file", "<style>{`.x { color: red; }`}</style>"],
    ["a style block in an svg file", "<svg><style>\n  .a { fill: tomato }\n</style></svg>", "x.svg"],
    ["a style block in an html file", "<style type=\"text/css\">body { background: white; }</style>", "x.html"],
    ["a css-tagged template", "const s = css`\n  border: 1px solid gray;\n`;"],
    ["cssText assigned in js", 'el.style.cssText = "color: red; margin: 0";', "x.js"],
    ["cssText appended in ts", "el.style.cssText += `background: black`;", "x.ts"],
    ["cssText in an object", "Object.assign(el.style, { cssText: 'outline: 1px solid navy' });", "x.ts"],
    ["an unquoted html colour attribute", "<font color=red>x</font>", "x.html"],
    ["a quoted html bgcolor", '<td bgcolor="white">x</td>', "x.html"],
    // ── fix round 2, item 2: a named colour in a branch of a style value ──
    ["a ternary's first branch", 'style={{ background: cond ? "red" : "var(--bg)" }}'],
    ["a ternary's second branch", 'style={{ background: cond ? "var(--bg)" : "white" }}'],
    ["after ??", 'style={{ color: c ?? "red" }}'],
    ["after ||", "style={{ borderColor: c || 'black' }}"],
  ];
  it.each(bad)("flags %s", (_n, sample, file) => {
    expect(violation(sample, file)).toBe(true);
  });

  const ok: [string, string, string?][] = [
    ["svg attributes", '<path stroke="currentColor" fill="none" />'],
    ["keywords", "a { background: transparent; color: inherit; border-color: currentColor }", "x.css"],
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
    // ── fix round 1, ruling 4: interface copy is not a colour ──
    ["copy as JSX text", "<p>Trailer color: red</p>"],
    ["copy as a label", '<Field label="Color: Black" />'],
    ["copy with a property-like word", "<p>Background: white trucks only</p>"],
    ["copy on its own line", "<p>\n  Color: red\n</p>"],
    ["copy in a string", 'const hint = "Paint color: white";'],
    ["copy in a message", 'const m = { unit_color: "Trailer color: red" };'],
    ["a css comment", "/* color: red was the old value */\na { color: var(--bad); }", "x.css"],
    // ── fix round 2: interface copy still passes ──
    ["copy as a placeholder", '<Input placeholder="Color: red" />'],
    ["copy in html", "<p>Trailer color: red</p>", "x.html"],
    ["a style block of tokens", "<style>{`.x { color: var(--bad); }`}</style>"],
    ["a ternary of tokens", 'style={{ color: bad ? "var(--bad)" : "inherit" }}'],
    ["a ternary of copy", 'const label = cond ? "Red truck" : "White trailer";'],
  ];
  it.each(ok)("allows %s", (_n, sample, file) => {
    expect(violation(sample, file)).toBe(false);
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
    const bad = files.filter((f) => violation(readFileSync(f, "utf8"), f));
    expect(bad, "Use a token from src/app/globals.css (bg-panel, text-muted, border-line, ...).").toEqual([]);
  });
});
