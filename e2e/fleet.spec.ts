// Group 2 (spec 2026-12-01): the status menu in the row, the bulk status bar, the
// Fleet board's hide, and the hidden built-in trailer type. Against the seeded
// local stack (scripts/seed-steps/board-layout.ts hides the "Other" trailer type).
//
// Reruns and neighbours. Every truck a test changes is one the test creates
// itself (unique unit number) and archives again at its end, so no seeded truck
// moves tabs and the other specs' counts stay the seed's.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn, unique } from "./helpers";

const uniqueUnit = (prefix: string) => unique(prefix).toUpperCase().slice(0, 20);
const rows = (page: Page) => page.locator("tr[data-row]");

/**
 * Clicks the point where the element is drawn, as a person does. Playwright's own click scrolls the element
 * into view first, and that scrolls a clipping table cell (overflow: hidden) as well: a status menu cut off
 * by its cell passed that click while on screen only a thin strip of it showed (production, 2026-12-08).
 */
async function clickAsDrawn(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeInViewport({ ratio: 1 });
  const box = await target.boundingBox();
  if (!box) throw new Error("The element has no box on the page");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Creates an active truck through the New truck form and returns to the page's start. */
async function createTruck(page: Page, unit: string): Promise<void> {
  await page.goto("/trucks?new=1");
  const form = page.getByRole("dialog", { name: "New truck" });
  await form.getByLabel("Unit number").fill(unit);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
}

/** Archives a truck of this run through its panel, leaving the lists as the seed has them. */
async function archiveTruck(page: Page, unit: string): Promise<void> {
  await page.goto(`/trucks?tab=all&q=${encodeURIComponent(unit)}`);
  await rows(page).filter({ hasText: unit }).getByRole("link").first().click();
  const panel = page.getByRole("complementary", { name: `Truck ${unit}` });
  await panel.getByRole("link", { name: "Archive", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Archive truck ${unit}` });
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
}

test.describe("status, board and fleet lists", () => {
  test("status in the row keeps the tab and names where the truck went", async ({ page }) => {
    await signIn(page, "owner");
    const unit = uniqueUnit("st");
    await createTruck(page, unit);
    try {
      await page.goto(`/trucks?tab=active&q=${encodeURIComponent(unit)}`);
      const row = rows(page).filter({ hasText: unit });
      await expect(row).toHaveCount(1);
      await row.getByRole("button", { name: /Active/ }).click();
      await clickAsDrawn(page, page.getByRole("menuitem", { name: "Inactive" }));

      await expect(page).toHaveURL(/[?&]tab=active/);
      await expect(page).toHaveURL(/[?&]moved=[0-9a-f-]{36}/);
      await expect(page.getByRole("status").filter({ hasText: `Truck ${unit} moved to Inactive` })).toBeVisible();
      await expect(rows(page).filter({ hasText: unit })).toHaveCount(0);
    } finally {
      await archiveTruck(page, unit);
    }
  });

  test("bulk status for three trucks says how many were set", async ({ page }) => {
    await signIn(page, "owner");
    const prefix = uniqueUnit("bk").slice(0, 16);
    const units = ["A", "B", "C"].map((s) => `${prefix}${s}`);
    for (const u of units) await createTruck(page, u);
    try {
      await page.goto(`/trucks?tab=active&q=${encodeURIComponent(prefix)}`);
      await expect(rows(page)).toHaveCount(3);
      for (const u of units) await page.getByRole("checkbox", { name: `Select Truck ${u}` }).check();
      await page.getByRole("button", { name: /^Set status/ }).click();
      await clickAsDrawn(page, page.getByRole("menuitem", { name: "Out of service" }));
      await expect(page.getByRole("status").filter({ hasText: "3 trucks set to Out of service" })).toBeVisible();
    } finally {
      for (const u of units) await archiveTruck(page, u);
    }
  });

  test("a truck hidden on the board is under Hidden", async ({ page }) => {
    await signIn(page, "owner");
    const unit = uniqueUnit("bd");
    await createTruck(page, unit);
    try {
      await page.goto(`/fleet?edit=1&q=${encodeURIComponent(unit)}`);
      const row = rows(page).filter({ hasText: unit });
      await expect(row).toHaveCount(1);
      await row.getByRole("button", { name: "Hide from board" }).click();
      await expect(rows(page).filter({ hasText: unit })).toHaveCount(0);

      await page.goto(`/fleet?tab=hidden&q=${encodeURIComponent(unit)}`);
      await expect(rows(page).filter({ hasText: unit })).toHaveCount(1);
    } finally {
      await archiveTruck(page, unit);
    }
  });

  test("a trailer type hidden in Fleet lists is not in the new trailer form", async ({ page }) => {
    await signIn(page, "owner");
    await page.goto("/trailers?new=1");
    const form = page.getByRole("dialog", { name: "New trailer" });
    await expect(form).toBeVisible();
    const type = form.getByLabel("Type", { exact: true });
    await expect(type.locator("option", { hasText: "Dry van" })).toHaveCount(1);
    await expect(type.locator("option", { hasText: /^Other$/ })).toHaveCount(0);
  });
});
