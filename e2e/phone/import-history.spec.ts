// Phone (docs/mobile.md): Import's Loads (history) section fits the screen:
// the blank-file row is a full-width 44px target, its hint wraps, and a
// history file's preview (the fictional fixture, unique old numbers) does not
// scroll sideways. Nothing is applied.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../helpers";

async function expectNoSidewaysScroll(page: Page, what: string): Promise<void> {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { doc: document.documentElement.scrollWidth, vw: window.innerWidth, main: main ? { scroll: main.scrollWidth, client: main.clientWidth } : null };
  });
  expect(m.doc, `${what}: the page is wider than the screen`).toBeLessThanOrEqual(m.vw);
  if (m.main) expect(m.main.scroll, `${what}: <main> scrolls sideways`).toBeLessThanOrEqual(m.main.client);
}

test("phone: the load history section and its preview fit the screen", async ({ page }) => {
  const run = Date.now().toString(36).toUpperCase().slice(-6);
  await signIn(page, "owner");
  await page.goto("/import");
  await expectNoSidewaysScroll(page, "/import");
  const blank = page.getByRole("link", { name: "Download a blank file: Loads (history)" });
  await expect(blank).toHaveCSS("min-height", "44px");
  expect((await blank.boundingBox())!.width).toBeGreaterThan(page.viewportSize()!.width - 60);
  await expect(page.locator("[data-import-history-hint]")).toBeVisible();

  const csv = (await readFile("src/lib/imports/fixtures/load-history.csv", "utf8")).replace(/^H-(\d{4})/gm, (_, n) => `P${run}-${n}`);
  await page.locator("#import-file").setInputFiles({ name: `phone-history-${run}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByRole("button", { name: "Upload and check" }).click();
  const preview = page.getByRole("form", { name: "Preview" });
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expect(preview.locator('tr[data-row="5"]')).toHaveAttribute("data-label", "error");
  await expectNoSidewaysScroll(page, "history preview");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Upload and check" })).toBeVisible();
});
