// Renders public/icons/icon.svg to the PNG icons of the installed app (docs/mobile.md) with the
// Playwright browser the project already has: no image library. Run after changing the SVG:
//   node scripts/render-icons.mjs
// "any" icons keep the SVG's rounded square on a transparent background; "maskable" and the
// apple-touch-icon fill the whole square (the platform cuts its own shape) and keep the mark inside
// the maskable safe zone (the middle 80%); the mark is drawn small enough for that in the SVG itself.
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const DIR = "public/icons";
const svg = readFileSync(`${DIR}/icon.svg`, "utf8");
/** The same drawing with square corners (maskable, apple). */
const square = svg.replace(/(<rect data-bg="" [^>]*?) rx="\d+"/, "$1");

const OUT = [
  { file: "icon-192.png", size: 192, svg },
  { file: "icon-512.png", size: 512, svg },
  { file: "favicon-32.png", size: 32, svg },
  { file: "maskable-192.png", size: 192, svg: square },
  { file: "maskable-512.png", size: 512, svg: square },
  { file: "apple-touch-icon.png", size: 180, svg: square },
];

const browser = await chromium.launch();
try {
  for (const o of OUT) {
    const page = await browser.newPage({ viewport: { width: o.size, height: o.size }, deviceScaleFactor: 1 });
    const sized = o.svg.replace("<svg ", `<svg width="${o.size}" height="${o.size}" `);
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
    await page.screenshot({ path: `${DIR}/${o.file}`, omitBackground: true, clip: { x: 0, y: 0, width: o.size, height: o.size } });
    await page.close();
    console.log(`${DIR}/${o.file}`);
  }
} finally {
  await browser.close();
}
