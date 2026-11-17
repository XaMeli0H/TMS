// The colour tokens of src/app/globals.css, read from the file itself, for the places that need a
// colour as a plain value instead of a CSS variable: the web app manifest (src/app/manifest.ts),
// which is built once at build time. The token file stays the only place colours are written.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const TOKEN_FILE = "src/app/globals.css";

/** The declarations of the first rule whose selector starts with `selector` (comments removed). */
function block(css: string, selector: string): string {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const at = clean.indexOf(selector);
  if (at < 0) throw new Error(`tokens: no rule for ${selector}`);
  const open = clean.indexOf("{", at);
  const close = clean.indexOf("}", open);
  return clean.slice(open + 1, close);
}

/** `--name` in the light (`:root`) or dark (`[data-theme="dark"]`) block of `css`. */
export function tokenValue(css: string, theme: "light" | "dark", name: string): string {
  const body = block(css, theme === "light" ? ":root,\n[data-theme=\"light\"]" : '[data-theme="dark"]');
  const m = new RegExp(`--${name}\\s*:\\s*([^;]+);`).exec(body);
  if (!m) throw new Error(`tokens: no --${name} in the ${theme} block`);
  return m[1].trim();
}

/** The token file's text (from the project root, where `next build` and the tests run). */
export function tokenCss(): string {
  return readFileSync(join(process.cwd(), TOKEN_FILE), "utf8");
}
